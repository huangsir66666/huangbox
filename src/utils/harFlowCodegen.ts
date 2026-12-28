import { buildRequestFuncName, type PythonLogStyle, type PythonTarget } from './curlParser';
import { jsonToPythonLiteral } from './jsonEngine';
import {
  tryParseCompositeJson,
  type CompositeEncoding,
  type FlowAnalysisResult,
  type HarEntryNode,
  type ParamLocation,
  type ParamTransfer,
  type UnresolvedParam,
} from './harFlowEngine';

interface TransferInfo {
  varName: string;
  fromStepNumber: number;
  sourceDisplay: string;
  matchedValue: string;
}

interface CompositeFieldPlan {
  parentLocation: ParamLocation;
  parentName: string;
  encoding: CompositeEncoding;
  localVarName: string;
  parsedObj: Record<string, unknown>;
  innerTransfers: Map<string, TransferInfo>;
  innerUnresolved: Map<string, UnresolvedParam>;
}

export interface StepOutputVar {
  varName: string;
  sourceLocation: ParamTransfer['fromLocation'];
  sourcePath: string;
  extractExpr: string;
  toSteps: number[];
}

export interface StepInputBinding {
  varName: string;
  fromStepNumber: number;
  sourceDisplay: string;
  toLocation: ParamTransfer['toLocation'];
  toName: string;
  valuePreview: string;
}

export interface StepCodeArtifact {
  stepNumber: number;
  funcName: string;
  inputBindings: StepInputBinding[];
  sharedConstSources: Record<string, number>;
  outputVars: StepOutputVar[];
  sessionManagedCookies: string[];
  explicitCookies: Record<string, string>;
  methodCode: string;
  compactMethodCode: string;
  hasOmittedKnownParams: boolean;
}

export interface FlowClassArtifact {
  className: string;
  steps: StepCodeArtifact[];
  fullClassCode: string;
}

export interface FlowCodegenOptions {
  target?: PythonTarget;
  logStyle?: PythonLogStyle;
  compactHeaders?: boolean;
}

const COMPACT_SKIP_HEADERS = new Set([
  'accept',
  'accept-charset',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'connection',
  'content-length',
  'cookie',
  'dnt',
  'host',
  'if-modified-since',
  'if-none-match',
  'pragma',
  'priority',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-storage-access',
  'sec-fetch-user',
  'te',
  'upgrade-insecure-requests',
]);

function isCompactSkipHeader(lowerName: string): boolean {
  return (
    COMPACT_SKIP_HEADERS.has(lowerName) ||
    lowerName.startsWith('sec-fetch-') ||
    lowerName.startsWith('sec-ch-')
  );
}

function toPySingleQuote(str: string): string {
  return `'${str.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}'`;
}

function toPyIdent(raw: string, fallback = 'param'): string {
  const cleaned =
    raw
      .replace(/^\$\.?/, '')
      .replace(/\[\d+\]/g, '')
      .replace(/^(?:meta|input)\[name="([^"]+)"\]$/i, '$1')
      .replace(/^[^?#]+[?#]/, '')
      .replace(/^response\.text\s*\(([^)]+)\)$/i, '$1')
      .replace(/^response\.text$/i, '')
      .replace(/^body:/i, '')
      .split('.')
      .pop() || '';

  const snake = cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!snake || snake === 'body' || snake === 'text' || snake === 'response' || /^\d/.test(snake)) {
    const fb = fallback
      .replace(/^\$\.?/, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return fb && !/^\d/.test(fb) ? fb : 'param';
  }

  const reserved = new Set([
    'from',
    'import',
    'class',
    'def',
    'return',
    'global',
    'lambda',
    'pass',
    'type',
    'id',
    'list',
    'dict',
    'str',
    'self',
  ]);
  return reserved.has(snake) ? `${snake}_val` : snake;
}

function toPascalClassName(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const parts = u.hostname
      .split('.')
      .filter((p) => !['www', 'api', 'm', 'com', 'cn', 'net', 'org', 'io', 'co'].includes(p.toLowerCase()));
    const base = (parts.length > 0 ? parts : [u.hostname.split('.')[0]])
      .map((p) => p.replace(/[^a-zA-Z0-9]/g, ''))
      .filter(Boolean)
      .map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase())
      .join('');
    return `${base || 'Api'}Flow`;
  } catch {
    return 'ApiFlow';
  }
}

/**
 * Converts JSONPath like `$.data.items[0].access_token` directly into
 * `response.json()['data']['items'][0]['access_token']`
 */
function jsonPathToDirectExpr(jsonPath: string): string {
  const stripped = jsonPath.replace(/^\$\.?/, '');
  if (!stripped) return 'response.json()';

  const parts: string[] = [];
  const regex = /([^.[\]]+)|\[(\d+|"[^"]*"|'[^']*')\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(stripped)) !== null) {
    if (match[1]) {
      parts.push(`[${toPySingleQuote(match[1])}]`);
    } else if (match[2]) {
      if (/^\d+$/.test(match[2])) {
        parts.push(`[${match[2]}]`);
      } else {
        const unquoted = match[2].slice(1, -1);
        parts.push(`[${toPySingleQuote(unquoted)}]`);
      }
    }
  }
  return `response.json()${parts.join('')}`;
}

/**
 * Automatically finds an exact, verified `response.text.split('left')[1].split('right')[0]`
 * expression that extracts `targetValue` from `sourceText`.
 */
export function buildResponseTextSplitExpr(sourceText: string, targetValue: string): string {
  if (!sourceText || !targetValue) return 'response.text';

  const pos = sourceText.indexOf(targetValue);
  if (pos === -1) return 'response.text';

  const afterPos = pos + targetValue.length;
  const afterChar = sourceText[afterPos] ?? '';

  // Choose a concise right delimiter right after targetValue
  let rightDelim = '';
  if (afterChar && !targetValue.includes(afterChar) && ['"', "'", '&', '<', '>', ',', ';', '}', ']', ')', '\n', '\r'].includes(afterChar)) {
    rightDelim = afterChar;
  } else {
    for (let rLen = 1; rLen <= 8; rLen++) {
      const cand = sourceText.slice(afterPos, afterPos + rLen);
      if (cand && !targetValue.includes(cand)) {
        rightDelim = cand;
        break;
      }
    }
  }

  // Expand left context backwards until split(leftDelim)[1] uniquely starts with targetValue
  const stopChars = new Set(['\n', '\r', '<', '{', ';', ',']);
  let leftStart = pos;
  let chosenLeft = '';

  for (let steps = 1; steps <= 64 && pos - steps >= 0; steps++) {
    leftStart = pos - steps;
    const candLeft = sourceText.slice(leftStart, pos);

    // Wait until we have at least a meaningful token (e.g. `name="xxx" content="` or `"State":"`)
    const hasBoundary =
      steps >= 6 &&
      (stopChars.has(sourceText[leftStart - 1] ?? '\n') ||
        sourceText[leftStart - 1] === ' ' ||
        steps >= 18);

    if (hasBoundary || leftStart === 0) {
      const splitParts = sourceText.split(candLeft);
      if (splitParts.length >= 2 && splitParts[1].startsWith(targetValue)) {
        chosenLeft = candLeft.trimStart();
        // Re-verify after trimStart
        const recheck = sourceText.split(chosenLeft);
        if (recheck.length >= 2 && recheck[1].startsWith(targetValue)) {
          break;
        }
        chosenLeft = candLeft;
        break;
      }
    }
  }

  // Fallback: take up to 24 chars immediately before pos
  if (!chosenLeft) {
    const fallbackStart = Math.max(0, pos - 24);
    const cand = sourceText.slice(fallbackStart, pos).replace(/^[\r\n]+/, '');
    if (cand) {
      const parts = sourceText.split(cand);
      if (parts.length >= 2 && parts[1].startsWith(targetValue)) {
        chosenLeft = cand;
      }
    }
  }

  if (chosenLeft && rightDelim) {
    const verified = sourceText.split(chosenLeft)[1]?.split(rightDelim)[0];
    if (verified === targetValue) {
      return `response.text.split(${toPySingleQuote(chosenLeft)})[1].split(${toPySingleQuote(rightDelim)})[0]`;
    }
  }

  if (chosenLeft) {
    return `response.text.split(${toPySingleQuote(chosenLeft)})[1]`;
  }

  return 'response.text';
}

function escapePyFStringPart(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\{/g, '{{')
    .replace(/\}/g, '}}')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function safeDecodeURIComp(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function formatPyExprValue(
  rawValue: string,
  matchedTransfer?: TransferInfo,
  importsUsed?: { quote: boolean; json: boolean; base64: boolean }
): { expr: string; comment?: string } {
  if (!matchedTransfer) {
    return { expr: JSON.stringify(rawValue) };
  }

  const { varName, matchedValue } = matchedTransfer;
  const authPrefix = rawValue.match(/^(Bearer|Token|JWT)\s+(.+)$/i);
  if (authPrefix) {
    return {
      expr: `f"${authPrefix[1]} {self.${varName}}"`,
    };
  }

  if (matchedValue && rawValue !== matchedValue) {
    // URL-encoded variant (e.g. Cookie stores `uVLH1+Rq...%3D%3D` while JSON returned `uVLH1+Rq...==`)
    if (safeDecodeURIComp(rawValue) === matchedValue) {
      if (importsUsed) importsUsed.quote = true;
      const preservedSpecials = ['+', '/', ':', '@', '!', '$', '&', "'", '(', ')', '*', ',', ';', '=']
        .filter((ch) => matchedValue.includes(ch) && rawValue.includes(ch))
        .join('');
      return {
        expr: `quote(self.${varName}, safe=${toPySingleQuote(preservedSpecials)})`,
      };
    }

    // Prefix / suffix wrapped value (e.g. `"B" + self.device_id` -> `f"B{self.device_id}"`)
    const idx = rawValue.indexOf(matchedValue);
    if (idx !== -1) {
      const prefix = rawValue.slice(0, idx);
      const suffix = rawValue.slice(idx + matchedValue.length);
      return {
        expr: `f"${escapePyFStringPart(prefix)}{self.${varName}}${escapePyFStringPart(suffix)}"`,
      };
    }
  }

  return {
    expr: `self.${varName}`,
  };
}

function renderAnnotatedDict(
  entries: Array<{ key: string; expr: string; comment?: string; isKnownStatic?: boolean }>,
  varName: string,
  omitKnownStatic = false
): { lines: string[]; omittedCount: number } {
  if (entries.length === 0) return { lines: [], omittedCount: 0 };

  if (!omitKnownStatic) {
    const lines = [`${varName} = {`];
    for (const item of entries) {
      const suffix = item.comment ? `  # ${item.comment}` : '';
      lines.push(`    ${JSON.stringify(item.key)}: ${item.expr},${suffix}`);
    }
    lines.push('}');
    return { lines, omittedCount: 0 };
  }

  const kept = entries.filter((e) => !e.isKnownStatic);
  const omittedCount = entries.length - kept.length;

  if (kept.length === 0) {
    return {
      lines: [`${varName} = { ... }  # ${omittedCount} 项已知参数`],
      omittedCount,
    };
  }

  const lines = [`${varName} = {`];
  for (const item of kept) {
    const suffix = item.comment ? `  # ${item.comment}` : '';
    lines.push(`    ${JSON.stringify(item.key)}: ${item.expr},${suffix}`);
  }
  if (omittedCount > 0) {
    lines.push(`    ...  # +${omittedCount} 项已知参数`);
  }
  lines.push('}');
  return { lines, omittedCount };
}

function subtreeHasDynamicOrUnresolved(
  pathPrefix: string,
  transferByPath: Map<string, unknown>,
  unresolvedByPath: Map<string, unknown>
): boolean {
  const check = (map: Map<string, unknown>) => {
    for (const k of map.keys()) {
      if (k === pathPrefix || k.startsWith(`${pathPrefix}.`) || k.startsWith(`${pathPrefix}[`)) {
        return true;
      }
    }
    return false;
  };
  return check(transferByPath) || check(unresolvedByPath);
}

function renderAnnotatedJsonBody(
  value: unknown,
  pathPrefix: string,
  transferByPath: Map<string, TransferInfo>,
  unresolvedByPath: Map<string, UnresolvedParam>,
  sharedConstByKeyVal: Map<string, { varName: string; firstStepNumber: number; hint: string }>,
  currentStepNumber: number,
  indentLevel = 0,
  omitKnownStatic = false,
  compositeVarByPath?: Map<string, string>,
  importsUsed?: { quote: boolean; json: boolean; base64: boolean }
): { code: string; omittedCount: number } {
  const pad = '    '.repeat(indentLevel);
  const nextPad = '    '.repeat(indentLevel + 1);

  const compVar = compositeVarByPath?.get(pathPrefix);
  if (compVar) {
    return { code: compVar, omittedCount: 0 };
  }

  if (value === null) return { code: 'None', omittedCount: 0 };
  if (typeof value === 'boolean') return { code: value ? 'True' : 'False', omittedCount: 0 };
  if (typeof value === 'number' || typeof value === 'string') {
    const tr = transferByPath.get(pathPrefix);
    if (tr) {
      return { code: formatPyExprValue(String(value), tr, importsUsed).expr, omittedCount: 0 };
    }
    const leaf = pathPrefix.replace(/^\$\.?/, '').split('.').pop()?.toLowerCase() || '';
    const shared = sharedConstByKeyVal.get(`${leaf}::${String(value)}`);
    if (shared) {
      return { code: `self.${shared.varName}`, omittedCount: 0 };
    }
    return { code: typeof value === 'number' ? String(value) : JSON.stringify(value), omittedCount: 0 };
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return { code: '[]', omittedCount: 0 };
    let omittedCount = 0;
    const items: string[] = [];
    value.forEach((item, idx) => {
      const childPath = `${pathPrefix}[${idx}]`;
      const hasImportant =
        Boolean(compositeVarByPath?.has(childPath)) ||
        subtreeHasDynamicOrUnresolved(childPath, transferByPath, unresolvedByPath);
      if (omitKnownStatic && !hasImportant) {
        omittedCount++;
        return;
      }
      const tr = transferByPath.get(childPath);
      const un = unresolvedByPath.get(childPath);
      const rendered = renderAnnotatedJsonBody(
        item,
        childPath,
        transferByPath,
        unresolvedByPath,
        sharedConstByKeyVal,
        currentStepNumber,
        indentLevel + 1,
        omitKnownStatic,
        compositeVarByPath,
        importsUsed
      );
      omittedCount += rendered.omittedCount;
      const comment = !tr && !compositeVarByPath?.has(childPath) && un ? `  # TODO: 未找到来源 (${un.hint})` : '';
      items.push(`${nextPad}${rendered.code},${comment}`);
    });
    if (omitKnownStatic && items.length === 0) {
      return { code: `[ ... ]`, omittedCount };
    }
    if (omitKnownStatic && omittedCount > 0) {
      items.push(`${nextPad}...  # +${omittedCount} 项已知参数`);
    }
    return { code: `[\n${items.join('\n')}\n${pad}]`, omittedCount };
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return { code: '{}', omittedCount: 0 };
    let omittedCount = 0;
    const lines: string[] = [];
    for (const [k, v] of entries) {
      const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
        ? `${pathPrefix}.${k}`
        : `${pathPrefix}[${JSON.stringify(k)}]`;
      const leaf = k.toLowerCase();
      const shared =
        typeof v === 'string' || typeof v === 'number'
          ? sharedConstByKeyVal.get(`${leaf}::${String(v)}`)
          : undefined;
      const isSharedAtFirstStep = Boolean(shared && shared.firstStepNumber === currentStepNumber);
      const isCompositeField = Boolean(compositeVarByPath?.has(childPath));
      const hasImportant =
        isCompositeField ||
        isSharedAtFirstStep ||
        subtreeHasDynamicOrUnresolved(childPath, transferByPath, unresolvedByPath);
      if (omitKnownStatic && !hasImportant) {
        omittedCount++;
        continue;
      }
      const tr = transferByPath.get(childPath);
      const un = unresolvedByPath.get(childPath);
      const rendered = renderAnnotatedJsonBody(
        v,
        childPath,
        transferByPath,
        unresolvedByPath,
        sharedConstByKeyVal,
        currentStepNumber,
        indentLevel + 1,
        omitKnownStatic,
        compositeVarByPath,
        importsUsed
      );
      omittedCount += rendered.omittedCount;
      // If hoisted to `self.xxx = ... # TODO` at top of first step, no need to duplicate TODO inline here
      const comment = !tr && !shared && !isCompositeField && un ? `  # TODO: 未找到来源 (${un.hint})` : '';
      lines.push(`${nextPad}${JSON.stringify(k)}: ${rendered.code},${comment}`);
    }
    if (omitKnownStatic && lines.length === 0) {
      return { code: `{ ... }  # ${omittedCount} 项已知参数`, omittedCount };
    }
    if (omitKnownStatic && omittedCount > 0) {
      lines.push(`${nextPad}...  # +${omittedCount} 项已知参数`);
    }
    return { code: `{\n${lines.join('\n')}\n${pad}}`, omittedCount };
  }

  return { code: jsonToPythonLiteral(value, indentLevel), omittedCount: 0 };
}

function indentLines(lines: string[], spaces: number): string {
  const pad = ' '.repeat(spaces);
  return lines
    .join('\n')
    .split('\n')
    .map((l) => (l.length > 0 ? `${pad}${l}` : ''))
    .join('\n');
}

function buildFilteredHeaders(
  entry: HarEntryNode,
  tracedHeaderNames: Set<string>,
  unresolvedHeaderNames: Set<string>,
  compactHeaders: boolean
): Array<{ name: string; value: string }> {
  const out: Array<{ name: string; value: string }> = [];
  const seen = new Set<string>();

  for (const h of entry.requestHeaders) {
    const lower = h.name.toLowerCase();
    if (lower.startsWith(':') || lower === 'cookie' || lower === 'content-length' || lower === 'host') continue;
    if (seen.has(lower)) continue;
    seen.add(lower);

    const isImportant = tracedHeaderNames.has(lower) || unresolvedHeaderNames.has(lower);
    if (compactHeaders && !isImportant && isCompactSkipHeader(lower)) {
      continue;
    }
    out.push(h);
  }
  return out;
}

function toPyLiteral(val: string | number | boolean): string {
  if (typeof val === 'boolean') return val ? 'True' : 'False';
  if (typeof val === 'number') return String(val);
  return toPySingleQuote(val);
}

function jsonPathToDataExpr(jsonPath: string, rootVar = 'data'): string {
  return jsonPathToDirectExpr(jsonPath).replace(/^response\.json\(\)/, rootVar);
}

function formatSourceDisplay(location: ParamTransfer['fromLocation'], path: string): string {
  if (location === 'json') return jsonPathToDirectExpr(path);
  if (location === 'html') return 'response.text';
  if (location === 'set-cookie') return `Set-Cookie:${path}`;
  return `response.headers['${path}']`;
}

export function generateHarFlowClass(
  analysis: FlowAnalysisResult,
  options: FlowCodegenOptions = {}
): FlowClassArtifact {
  const {
    target = 'curl_cffi',
    logStyle = 'loguru',
    compactHeaders = true,
  } = options;

  const logFn = logStyle === 'loguru' ? 'logger.info' : 'print';

  const entryIndexToStepNum = new Map<number, number>();
  for (const s of analysis.steps) {
    entryIndexToStepNum.set(s.entry.index, s.stepNumber);
  }

  // Unique method names per step
  const usedFuncNames = new Set<string>();
  const stepFuncNames = new Map<number, string>();
  for (const step of analysis.steps) {
    let baseName = buildRequestFuncName(step.entry.baseUrl);
    if (usedFuncNames.has(baseName)) {
      let n = 2;
      while (usedFuncNames.has(`${baseName}_${n}`)) n++;
      baseName = `${baseName}_${n}`;
    }
    usedFuncNames.add(baseName);
    stepFuncNames.set(step.stepNumber, baseName);
  }

  // Assign unique `self.<varName>` names across the class for every non-cookie produced value
  const globalUsedVars = new Set<string>(['session']);
  const outputVarLookup = new Map<string, string>(); // `${fromStepNum}::${fromLocation}::${fromPath}::${matchedValue}` -> varName
  const stepOutputDefs = new Map<number, StepOutputVar[]>();

  for (const step of analysis.steps) {
    const defs: StepOutputVar[] = [];
    const seenInStep = new Map<string, StepOutputVar>();

    for (const out of step.outgoing) {
      // ONLY skip Set-Cookie when consumed as a Cookie (managed automatically by self.session).
      // When a Set-Cookie value is consumed by a Request Header / Query / Body / Path (e.g. Header "Session-Id"),
      // we MUST extract it explicitly onto `self.<varName> = response.cookies.get(...)`!
      if (out.fromLocation === 'set-cookie' && out.toLocation === 'cookie') continue;

      const lookupKey = `${step.stepNumber}::${out.fromLocation}::${out.fromPath}::${out.matchedValue}`;
      const existing = seenInStep.get(lookupKey);
      if (existing) {
        if (!existing.toSteps.includes(out.toStepNumber)) existing.toSteps.push(out.toStepNumber);
        continue;
      }

      // Name variable clearly: for HTML raw response.text or compound Set-Cookie matches, prioritize target param name
      let candidate =
        (out.fromLocation === 'html' && out.fromPath.startsWith('response.text')) ||
        out.fromLocation === 'set-cookie'
          ? toPyIdent(out.toName, out.fromPath)
          : toPyIdent(out.fromPath, out.toName);

      if (globalUsedVars.has(candidate)) {
        let idx = 2;
        while (globalUsedVars.has(`${candidate}_${idx}`)) idx++;
        candidate = `${candidate}_${idx}`;
      }
      globalUsedVars.add(candidate);
      outputVarLookup.set(lookupKey, candidate);

      // Build direct extraction expression
      let extractExpr = '';
      if (out.fromLocation === 'json') {
        extractExpr = jsonPathToDirectExpr(out.fromPath);
      } else if (out.fromLocation === 'set-cookie') {
        const cookieObj = step.entry.responseCookies.find((c) => c.name === out.fromPath);
        if (cookieObj && cookieObj.value !== out.matchedValue && cookieObj.value.includes(out.matchedValue)) {
          extractExpr = buildResponseTextSplitExpr(cookieObj.value, out.matchedValue).replace(
            /^response\.text/,
            `response.cookies.get(${toPySingleQuote(out.fromPath)}, '')`
          );
        } else {
          extractExpr = `response.cookies.get(${toPySingleQuote(out.fromPath)}, '')`;
        }
      } else if (out.fromLocation === 'header') {
        const queryMatch = out.fromPath.match(/^([^?#]+)[?#](.+)$/);
        if (queryMatch) {
          const headerName = queryMatch[1];
          const paramKey = queryMatch[2];
          const rawHeader = step.entry.responseHeaders.find(
            (h) => h.name.toLowerCase() === headerName.toLowerCase()
          )?.value;
          const cleanKeyPrefix = `${paramKey}=`;
          if (rawHeader && rawHeader.split(cleanKeyPrefix)[1]?.startsWith(out.matchedValue)) {
            const afterVal = rawHeader.split(cleanKeyPrefix)[1].slice(out.matchedValue.length);
            const rightChar = afterVal[0];
            extractExpr = rightChar
              ? `response.headers.get(${toPySingleQuote(headerName)}, '').split(${toPySingleQuote(cleanKeyPrefix)})[1].split(${toPySingleQuote(rightChar)})[0]`
              : `response.headers.get(${toPySingleQuote(headerName)}, '').split(${toPySingleQuote(cleanKeyPrefix)})[1]`;
          } else if (rawHeader && rawHeader.includes(out.matchedValue)) {
            extractExpr = buildResponseTextSplitExpr(rawHeader, out.matchedValue).replace(
              /^response\.text/,
              `response.headers.get(${toPySingleQuote(headerName)}, '')`
            );
          } else {
            extractExpr = `response.headers.get(${toPySingleQuote(headerName)}, '').split(${toPySingleQuote(cleanKeyPrefix)})[1].split('&')[0]`;
          }
        } else {
          const rawHeader = step.entry.responseHeaders.find(
            (h) => h.name.toLowerCase() === out.fromPath.toLowerCase()
          )?.value;
          if (rawHeader && rawHeader !== out.matchedValue && rawHeader.includes(out.matchedValue)) {
            extractExpr = buildResponseTextSplitExpr(rawHeader, out.matchedValue).replace(
              /^response\.text/,
              `response.headers.get(${toPySingleQuote(out.fromPath)}, '')`
            );
          } else {
            extractExpr = `response.headers.get(${toPySingleQuote(out.fromPath)}, '')`;
          }
        }
      } else {
        // HTML / text: compute exact verified response.text.split('...')[1].split('...')[0]
        extractExpr = buildResponseTextSplitExpr(step.entry.responseBodyText, out.matchedValue);
      }

      const def: StepOutputVar = {
        varName: candidate,
        sourceLocation: out.fromLocation,
        sourcePath: out.fromPath,
        extractExpr,
        toSteps: [out.toStepNumber],
      };
      seenInStep.set(lookupKey, def);
      defs.push(def);
    }

    stepOutputDefs.set(step.stepNumber, defs);
  }

  // Detect repeated unresolved non-cookie constants (same key=value used across 2+ steps).
  // Hoist them into `self.<varName> = <val>` on their FIRST step so subsequent steps simply reuse `self.<varName>`!
  const sharedConstByKeyVal = new Map<
    string,
    { varName: string; firstStepNumber: number; rawValue: string; hint: string }
  >();
  const sharedConstDefsByStep = new Map<
    number,
    Array<{ varName: string; rawValue: string; hint: string }>
  >();

  // Gather candidate unresolved non-cookie params and count how many steps contain that same key=value
  const firstUnresolvedByKeyVal = new Map<
    string,
    { firstStepNumber: number; name: string; origName: string; rawValue: string; hint: string }
  >();

  for (const step of analysis.steps) {
    for (const u of step.unresolved) {
      if (u.location === 'cookie') continue;
      const origLeaf = u.name.replace(/^\$\.?/, '').split('.').pop() || u.name;
      const leaf = origLeaf.toLowerCase();
      const kvKey = `${leaf}::${u.rawValue}`;
      if (!firstUnresolvedByKeyVal.has(kvKey)) {
        firstUnresolvedByKeyVal.set(kvKey, {
          firstStepNumber: step.stepNumber,
          name: leaf,
          origName: origLeaf,
          rawValue: u.rawValue,
          hint: u.hint,
        });
      }
    }
  }

  for (const [kvKey, meta] of firstUnresolvedByKeyVal.entries()) {
    let usedInLaterStep = false;
    for (const step of analysis.steps) {
      if (step.stepNumber <= meta.firstStepNumber) continue;
      const hasSameInput = step.entry.inputs.some((inp) => {
        if (inp.location === 'cookie') return false;
        const inpLeaf = inp.name.replace(/^\$\.?/, '').split('.').pop()?.toLowerCase() || inp.name.toLowerCase();
        return inpLeaf === meta.name && inp.value === meta.rawValue;
      });
      if (hasSameInput) {
        usedInLaterStep = true;
        break;
      }
    }

    if (usedInLaterStep) {
      let candidate = toPyIdent(meta.origName, 'const');
      if (globalUsedVars.has(candidate)) {
        let idx = 2;
        while (globalUsedVars.has(`${candidate}_${idx}`)) idx++;
        candidate = `${candidate}_${idx}`;
      }
      globalUsedVars.add(candidate);
      sharedConstByKeyVal.set(kvKey, {
        varName: candidate,
        firstStepNumber: meta.firstStepNumber,
        rawValue: meta.rawValue,
        hint: meta.hint,
      });
      const list = sharedConstDefsByStep.get(meta.firstStepNumber) || [];
      list.push({ varName: candidate, rawValue: meta.rawValue, hint: meta.hint });
      sharedConstDefsByStep.set(meta.firstStepNumber, list);
    }
  }

  const stepArtifacts: StepCodeArtifact[] = [];
  // Track cookies already stored in self.session (either via Set-Cookie or an earlier self.session.cookies.update)
  const sessionCookieValues = new Map<string, string>();
  const importsUsed = { quote: false, json: false, base64: false };

  // Precompute common static headers shared across >= 2 steps so they are hoisted ONCE into
  // `self.session.headers.update({...})` in `__init__` instead of repeated in every method!
  const sharedSessionHeaders = new Map<string, { name: string; value: string }>(); // lowerName -> { name, value }
  if (analysis.steps.length >= 2) {
    const stepHeaderSnapshots: Array<Array<{ name: string; lower: string; value: string }>> = [];
    for (const step of analysis.steps) {
      const tracedSet = new Set<string>();
      const unresolvedSet = new Set<string>();
      for (const inc of step.incoming) {
        if (inc.toLocation === 'header') tracedSet.add(inc.toName.toLowerCase());
      }
      for (const u of step.unresolved) {
        if (u.location === 'header') unresolvedSet.add(u.name.toLowerCase());
      }
      for (const h of step.entry.requestHeaders) {
        const leaf = h.name.toLowerCase();
        if (sharedConstByKeyVal.has(`${leaf}::${h.value}`)) {
          tracedSet.add(leaf);
        }
      }
      const filtered = buildFilteredHeaders(step.entry, tracedSet, unresolvedSet, compactHeaders);
      const staticOnly = filtered
        .filter((h) => {
          const lower = h.name.toLowerCase();
          return !tracedSet.has(lower) && !unresolvedSet.has(lower);
        })
        .map((h) => ({ name: h.name, lower: h.name.toLowerCase(), value: h.value }));
      stepHeaderSnapshots.push(staticOnly);
    }

    const valueCounts = new Map<string, Map<string, { count: number; origName: string }>>();
    for (const list of stepHeaderSnapshots) {
      for (const h of list) {
        const byVal = valueCounts.get(h.lower) || new Map<string, { count: number; origName: string }>();
        const prev = byVal.get(h.value);
        byVal.set(h.value, { count: (prev?.count || 0) + 1, origName: prev?.origName || h.name });
        valueCounts.set(h.lower, byVal);
      }
    }

    for (const [lower, byVal] of valueCounts.entries()) {
      // Never hoist Content-Type / Origin globally if a GET step doesn't send them (keep request-specific headers clean)
      if (lower === 'content-type' || lower === 'origin') continue;
      let topVal = '';
      let topCount = 0;
      let origName = lower;
      for (const [val, meta] of byVal.entries()) {
        if (meta.count > topCount) {
          topCount = meta.count;
          topVal = val;
          origName = meta.origName;
        }
      }
      if (topCount >= 2) {
        sharedSessionHeaders.set(lower, { name: origName, value: topVal });
      }
    }
  }

  for (const step of analysis.steps) {
    const funcName = stepFuncNames.get(step.stepNumber)!;
    const { entry } = step;

    const sessionManagedCookies: string[] = [];
    const sessionManagedCookieSet = new Set<string>();
    const inputBindings: StepInputBinding[] = [];

    const queryTransfer = new Map<string, TransferInfo>();
    const headerTransfer = new Map<string, TransferInfo>();
    const cookieTransfer = new Map<string, TransferInfo>();
    const bodyTransfer = new Map<string, TransferInfo>();
    const pathTransfer = new Map<number, TransferInfo>();
    const compositePlans = new Map<string, CompositeFieldPlan>(); // `${parentLocation}::${parentName}` -> plan
    const usedLocalCompositeVars = new Set<string>(['url', 'params', 'headers', 'data', 'json_data', 'response']);

    const getOrCreateCompositePlan = (
      comp: NonNullable<ParamTransfer['composite']>,
      parentRawValue: string
    ): CompositeFieldPlan | null => {
      const key = `${comp.parentLocation}::${comp.parentName}`;
      const existing = compositePlans.get(key);
      if (existing) return existing;
      const parsed = tryParseCompositeJson(parentRawValue);
      if (!parsed) return null;
      let varName = toPyIdent(comp.parentName, 'payload');
      if (usedLocalCompositeVars.has(varName)) {
        let n = 2;
        while (usedLocalCompositeVars.has(`${varName}_${n}`)) n++;
        varName = `${varName}_${n}`;
      }
      usedLocalCompositeVars.add(varName);
      const plan: CompositeFieldPlan = {
        parentLocation: comp.parentLocation,
        parentName: comp.parentName,
        encoding: comp.encoding,
        localVarName: varName,
        parsedObj: parsed.parsed,
        innerTransfers: new Map(),
        innerUnresolved: new Map(),
      };
      compositePlans.set(key, plan);
      return plan;
    };

    const findParentRawValue = (loc: ParamLocation, name: string): string => {
      const found = entry.inputs.find((inp) => !inp.composite && inp.location === loc && inp.name === name);
      return found?.value || '';
    };

    for (const inc of step.incoming) {
      const fromStepNumber = entryIndexToStepNum.get(inc.fromStepIndex);
      if (!fromStepNumber) continue;

      if (inc.fromLocation === 'set-cookie' && inc.toLocation === 'cookie' && !inc.composite) {
        if (!sessionManagedCookieSet.has(inc.toName)) {
          sessionManagedCookieSet.add(inc.toName);
          sessionManagedCookies.push(inc.toName);
        }
        continue;
      }

      const lookupKey = `${fromStepNumber}::${inc.fromLocation}::${inc.fromPath}::${inc.matchedValue}`;
      const varName = outputVarLookup.get(lookupKey) || toPyIdent(inc.toName, 'param');
      const sourceDisplay = formatSourceDisplay(inc.fromLocation, inc.fromPath);

      inputBindings.push({
        varName,
        fromStepNumber,
        sourceDisplay,
        toLocation: inc.toLocation,
        toName: inc.toName,
        valuePreview: inc.valuePreview,
      });

      const info: TransferInfo = {
        varName,
        fromStepNumber,
        sourceDisplay,
        matchedValue: inc.matchedValue,
      };

      if (inc.composite) {
        const rawParent = findParentRawValue(inc.composite.parentLocation, inc.composite.parentName);
        const plan = getOrCreateCompositePlan(inc.composite, rawParent);
        if (plan) {
          plan.innerTransfers.set(inc.composite.innerPath, info);
        }
        continue;
      }

      if (inc.toLocation === 'query') queryTransfer.set(inc.toName, info);
      else if (inc.toLocation === 'header') headerTransfer.set(inc.toName.toLowerCase(), info);
      else if (inc.toLocation === 'cookie') cookieTransfer.set(inc.toName, info);
      else if (inc.toLocation === 'body') bodyTransfer.set(inc.toName, info);
      else if (inc.toLocation === 'path') {
        const m = inc.toName.match(/^path\[(\d+)\]$/);
        if (m) pathTransfer.set(Number(m[1]), info);
      }
    }

    const unresolvedQuery = new Map<string, UnresolvedParam>();
    const unresolvedHeader = new Map<string, UnresolvedParam>();
    const unresolvedBody = new Map<string, UnresolvedParam>();
    const unresolvedCookieMap = new Map<string, UnresolvedParam>();

    for (const u of step.unresolved) {
      if (u.composite) {
        const key = `${u.composite.parentLocation}::${u.composite.parentName}`;
        const plan = compositePlans.get(key);
        if (plan) {
          plan.innerUnresolved.set(u.composite.innerPath, u);
          continue;
        }
      }
      if (u.location === 'query') unresolvedQuery.set(u.name, u);
      else if (u.location === 'header') unresolvedHeader.set(u.name.toLowerCase(), u);
      else if (u.location === 'body') unresolvedBody.set(u.name, u);
      else if (u.location === 'cookie') unresolvedCookieMap.set(u.name, u);
    }

    // Build quick lookup maps for composite fields per location
    const compositeByQuery = new Map<string, CompositeFieldPlan>();
    const compositeByHeader = new Map<string, CompositeFieldPlan>();
    const compositeByCookie = new Map<string, CompositeFieldPlan>();
    const compositeByBody = new Map<string, CompositeFieldPlan>();
    const compositeBodyVarMap = new Map<string, string>();
    for (const plan of compositePlans.values()) {
      if (plan.parentLocation === 'query') compositeByQuery.set(plan.parentName, plan);
      else if (plan.parentLocation === 'header') compositeByHeader.set(plan.parentName.toLowerCase(), plan);
      else if (plan.parentLocation === 'cookie') compositeByCookie.set(plan.parentName, plan);
      else if (plan.parentLocation === 'body') {
        compositeByBody.set(plan.parentName, plan);
        compositeBodyVarMap.set(plan.parentName, plan.localVarName);
      }
    }

    // URL line
    let urlLine: string;
    if (pathTransfer.size > 0) {
      const segs = entry.pathname.split('/').filter(Boolean);
      const interpolatedPath =
        '/' +
        segs
          .map((seg, idx) => {
            const tr = pathTransfer.get(idx);
            return tr ? `{self.${tr.varName}}` : seg;
          })
          .join('/');
      urlLine = `url = f"${entry.origin}${interpolatedPath}"`;
    } else {
      urlLine = `url = ${JSON.stringify(entry.baseUrl)}`;
    }

    // Cookies that are NOT managed by earlier Set-Cookie AND not already set to the same value in self.session.cookies
    const newOrChangedCookies: Array<{
      name: string;
      value: string;
      transfer?: TransferInfo;
      composite?: CompositeFieldPlan;
      unresolved?: UnresolvedParam;
    }> = [];
    for (const c of entry.requestCookies) {
      if (sessionManagedCookieSet.has(c.name)) continue;
      if (sessionCookieValues.get(c.name) === c.value) continue;
      newOrChangedCookies.push({
        name: c.name,
        value: c.value,
        transfer: cookieTransfer.get(c.name),
        composite: compositeByCookie.get(c.name),
        unresolved: unresolvedCookieMap.get(c.name),
      });
    }

    const sharedConstSources: Record<string, number> = {};
    const stepSharedDefs = sharedConstDefsByStep.get(step.stepNumber) || [];

    const lookupSharedConst = (rawKey: string, rawVal: string) => {
      const leaf = rawKey.replace(/^\$\.?/, '').split('.').pop()?.toLowerCase() || rawKey.toLowerCase();
      const hit = sharedConstByKeyVal.get(`${leaf}::${rawVal}`);
      if (hit && hit.firstStepNumber < step.stepNumber) {
        sharedConstSources[hit.varName] = hit.firstStepNumber;
      }
      return hit;
    };

    const buildMethodBody = (omitKnownStatic: boolean): { lines: string[]; omittedCount: number } => {
      const bodyLines: string[] = [];
      let omittedTotal = 0;

      // Define shared unresolved constants ONCE on their first step
      for (const sc of stepSharedDefs) {
        bodyLines.push(`self.${sc.varName} = ${JSON.stringify(sc.rawValue)}  # TODO: 未找到来源 (${sc.hint})`);
      }

      bodyLines.push(urlLine);

      const emitCompositePlans = (plans: Iterable<CompositeFieldPlan>) => {
        for (const plan of plans) {
          importsUsed.json = true;
          if (plan.encoding === 'base64-json') importsUsed.base64 = true;
          const dictVar = `${plan.localVarName}_data`;
          const rendered = renderAnnotatedJsonBody(
            plan.parsedObj,
            '$',
            plan.innerTransfers,
            plan.innerUnresolved,
            sharedConstByKeyVal,
            step.stepNumber,
            0,
            omitKnownStatic,
            undefined,
            importsUsed
          );
          omittedTotal += rendered.omittedCount;
          bodyLines.push(`${dictVar} = ${rendered.code}`);
          if (plan.encoding === 'base64-json') {
            bodyLines.push(
              `${plan.localVarName} = base64.b64encode(json.dumps(${dictVar}, separators=(",", ":")).encode()).decode()`
            );
          } else {
            bodyLines.push(`${plan.localVarName} = json.dumps(${dictVar}, separators=(",", ":"))`);
          }
        }
      };

      // Query params
      if (entry.queryParams.length > 0) {
        emitCompositePlans(compositeByQuery.values());
        const qEntries = entry.queryParams.map((q) => {
          const comp = compositeByQuery.get(q.name);
          if (comp) {
            return { key: q.name, expr: comp.localVarName, comment: undefined, isKnownStatic: false };
          }
          const tr = queryTransfer.get(q.name);
          const un = unresolvedQuery.get(q.name);
          if (tr) {
            const fmt = formatPyExprValue(q.value, tr, importsUsed);
            return { key: q.name, expr: fmt.expr, comment: fmt.comment, isKnownStatic: false };
          }
          const shared = lookupSharedConst(q.name, q.value);
          if (shared) {
            return {
              key: q.name,
              expr: `self.${shared.varName}`,
              comment: undefined,
              isKnownStatic: shared.firstStepNumber < step.stepNumber,
            };
          }
          return {
            key: q.name,
            expr: JSON.stringify(q.value),
            comment: un ? `TODO: 未找到来源 (${un.hint})` : undefined,
            isKnownStatic: !un,
          };
        });
        const renderedQ = renderAnnotatedDict(qEntries, 'params', omitKnownStatic);
        bodyLines.push(...renderedQ.lines);
        omittedTotal += renderedQ.omittedCount;
      }

      // Headers
      const tracedHeaderSet = new Set([...headerTransfer.keys(), ...compositeByHeader.keys()]);
      const unresolvedHeaderSet = new Set(unresolvedHeader.keys());
      // Keep headers that reference a shared constant even in compact header filter
      for (const h of entry.requestHeaders) {
        if (lookupSharedConst(h.name, h.value)) {
          tracedHeaderSet.add(h.name.toLowerCase());
        }
      }
      const rawFilteredHeaders = buildFilteredHeaders(entry, tracedHeaderSet, unresolvedHeaderSet, compactHeaders);
      // Omit headers already set to the exact same value on `self.session.headers` in `__init__`
      const filteredHeaders = rawFilteredHeaders.filter((h) => {
        const lower = h.name.toLowerCase();
        if (
          headerTransfer.has(lower) ||
          compositeByHeader.has(lower) ||
          unresolvedHeader.has(lower) ||
          lookupSharedConst(h.name, h.value)
        ) {
          return true;
        }
        const sharedH = sharedSessionHeaders.get(lower);
        return !(sharedH && sharedH.value === h.value);
      });
      if (filteredHeaders.length > 0) {
        emitCompositePlans(compositeByHeader.values());
        const hEntries = filteredHeaders.map((h) => {
          const lower = h.name.toLowerCase();
          const comp = compositeByHeader.get(lower);
          if (comp) {
            return { key: h.name, expr: comp.localVarName, comment: undefined, isKnownStatic: false };
          }
          const tr = headerTransfer.get(lower);
          const un = unresolvedHeader.get(lower);
          if (tr) {
            const fmt = formatPyExprValue(h.value, tr, importsUsed);
            return { key: h.name, expr: fmt.expr, comment: fmt.comment, isKnownStatic: false };
          }
          const shared = lookupSharedConst(h.name, h.value);
          if (shared) {
            return {
              key: h.name,
              expr: `self.${shared.varName}`,
              comment: undefined,
              isKnownStatic: shared.firstStepNumber < step.stepNumber,
            };
          }
          return {
            key: h.name,
            expr: JSON.stringify(h.value),
            comment: un ? `TODO: 未找到来源 (${un.hint})` : undefined,
            isKnownStatic: !un,
          };
        });
        const renderedH = renderAnnotatedDict(hEntries, 'headers', omitKnownStatic);
        bodyLines.push(...renderedH.lines);
        omittedTotal += renderedH.omittedCount;
      }

      // Cookies: merge into self.session.cookies via `.update({...})` so previous session cookies are NEVER overwritten/lost!
      if (newOrChangedCookies.length > 0) {
        const activeCookiePlans = newOrChangedCookies
          .map((c) => c.composite)
          .filter((p): p is CompositeFieldPlan => Boolean(p));
        emitCompositePlans(activeCookiePlans);
        const cookieEntries = newOrChangedCookies.map((c) => {
          if (c.composite) {
            return {
              key: c.name,
              expr: c.composite.localVarName,
              comment: undefined,
              isKnownStatic: false,
            };
          }
          if (c.transfer) {
            const fmt = formatPyExprValue(c.value, c.transfer, importsUsed);
            return {
              key: c.name,
              expr: fmt.expr,
              comment: fmt.comment,
              isKnownStatic: false,
            };
          }
          return {
            key: c.name,
            expr: JSON.stringify(c.value),
            comment: c.unresolved ? `TODO: 未找到来源 (${c.unresolved.hint})` : undefined,
            isKnownStatic: !c.unresolved,
          };
        });
        const kept = omitKnownStatic ? cookieEntries.filter((e) => !e.isKnownStatic) : cookieEntries;
        const omittedCk = cookieEntries.length - kept.length;
        omittedTotal += omittedCk;

        if (omitKnownStatic && kept.length === 0) {
          bodyLines.push(`self.session.cookies.update({ ... })  # ${omittedCk} 项已知 Cookie`);
        } else {
          bodyLines.push('self.session.cookies.update({');
          for (const item of kept) {
            const suffix = item.comment ? `  # ${item.comment}` : '';
            bodyLines.push(`    ${JSON.stringify(item.key)}: ${item.expr},${suffix}`);
          }
          if (omitKnownStatic && omittedCk > 0) {
            bodyLines.push(`    ...  # +${omittedCk} 项已知 Cookie`);
          }
          bodyLines.push('})');
        }
      }

      // Request Body
      let bodyArg = '';
      if (entry.requestBodyText.trim()) {
        emitCompositePlans(compositeByBody.values());
        const trimmed = entry.requestBodyText.trim();
        const looksJson =
          entry.requestBodyMime.toLowerCase().includes('json') ||
          (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
          (trimmed.startsWith('[') && trimmed.endsWith(']'));

        if (looksJson) {
          try {
            const parsedBody = JSON.parse(trimmed);
            // Record any sharedConstSources used in this JSON body
            for (const inp of entry.inputs) {
              if (inp.location === 'body') lookupSharedConst(inp.name, inp.value);
            }
            const rendered = renderAnnotatedJsonBody(
              parsedBody,
              '$',
              bodyTransfer,
              unresolvedBody,
              sharedConstByKeyVal,
              step.stepNumber,
              0,
              omitKnownStatic,
              compositeBodyVarMap,
              importsUsed
            );
            bodyLines.push(`json_data = ${rendered.code}`);
            omittedTotal += rendered.omittedCount;
            bodyArg = 'json=json_data';
          } catch {
            bodyLines.push(`data = ${JSON.stringify(trimmed)}`);
            bodyArg = 'data=data';
          }
        } else if (
          entry.requestBodyMime.toLowerCase().includes('application/x-www-form-urlencoded') ||
          (/^[^=\s&]+=[^&]*(&[^=\s&]+=[^&]*)*$/.test(trimmed) && !trimmed.includes('\n'))
        ) {
          const sp = new URLSearchParams(trimmed);
          const fEntries: Array<{ key: string; expr: string; comment?: string; isKnownStatic?: boolean }> = [];
          sp.forEach((v, k) => {
            const comp = compositeByBody.get(k);
            if (comp) {
              fEntries.push({ key: k, expr: comp.localVarName, comment: undefined, isKnownStatic: false });
              return;
            }
            const tr = bodyTransfer.get(k);
            const un = unresolvedBody.get(k);
            if (tr) {
              const fmt = formatPyExprValue(v, tr, importsUsed);
              fEntries.push({ key: k, expr: fmt.expr, comment: fmt.comment, isKnownStatic: false });
            } else {
              const shared = lookupSharedConst(k, v);
              if (shared) {
                fEntries.push({
                  key: k,
                  expr: `self.${shared.varName}`,
                  comment: undefined,
                  isKnownStatic: shared.firstStepNumber < step.stepNumber,
                });
              } else {
                fEntries.push({
                  key: k,
                  expr: JSON.stringify(v),
                  comment: un ? `TODO: 未找到来源 (${un.hint})` : undefined,
                  isKnownStatic: !un,
                });
              }
            }
          });
          const renderedF = renderAnnotatedDict(fEntries, 'data', omitKnownStatic);
          bodyLines.push(...renderedF.lines);
          omittedTotal += renderedF.omittedCount;
          bodyArg = 'data=data';
        } else {
          bodyLines.push(`data = ${JSON.stringify(trimmed)}`);
          bodyArg = 'data=data';
        }
      }

      // self.session.<method>(...) — NEVER pass cookies= here so Session's full CookieJar stays intact!
      const callArgs: string[] = ['url'];
      if (entry.queryParams.length > 0) callArgs.push('params=params');
      if (filteredHeaders.length > 0) callArgs.push('headers=headers');
      if (bodyArg) callArgs.push(bodyArg);

      const methodLower = entry.method.toLowerCase();
      const knownMethods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
      const callHead = knownMethods.includes(methodLower)
        ? `self.session.${methodLower}(`
        : `self.session.request(${JSON.stringify(entry.method)}, `;

      const buildCallLines = (): string[] => {
        if (callArgs.length <= 2) {
          return [`response = ${callHead}${callArgs.join(', ')})`];
        }
        const out = [`response = ${callHead}`];
        for (const arg of callArgs) {
          out.push(`    ${arg},`);
        }
        out.push(')');
        return out;
      };

      if (step.polling) {
        const { count, intervalSec, statusJsonPath, doneValue } = step.polling;
        const maxAttempts = Math.max(20, count * 3);
        bodyLines.push(`# 自动合并 ${count} 次轮询请求`);
        bodyLines.push(`for _ in range(${maxAttempts}):`);
        for (const cl of buildCallLines()) {
          bodyLines.push(`    ${cl}`);
        }
        if (statusJsonPath && doneValue !== undefined) {
          const checkExpr = jsonPathToDataExpr(statusJsonPath, 'data');
          bodyLines.push('    data = response.json()');
          bodyLines.push(`    if ${checkExpr} == ${toPyLiteral(doneValue)}:`);
          bodyLines.push('        break');
        } else {
          bodyLines.push('    # TODO: 按响应状态补充终止条件后 break');
          bodyLines.push('    break');
        }
        bodyLines.push(`    time.sleep(${intervalSec})`);
      } else {
        bodyLines.push(...buildCallLines());
      }

      bodyLines.push(`${logFn}(response.status_code)`);
      if (step.isTarget) {
        bodyLines.push(`${logFn}(response.text)`);
      }

      // Define extracted downstream parameters directly on `self.<varName>`
      const outDefs = stepOutputDefs.get(step.stepNumber) || [];
      for (const d of outDefs) {
        bodyLines.push(`self.${d.varName} = ${d.extractExpr}`);
      }

      return { lines: bodyLines, omittedCount: omittedTotal };
    };

    // Record updated cookies & response Set-Cookies into sessionCookieValues for subsequent steps
    const explicitCookies: Record<string, string> = {};
    for (const c of newOrChangedCookies) {
      explicitCookies[c.name] = c.value;
      sessionCookieValues.set(c.name, c.value);
    }
    for (const rc of entry.responseCookies) {
      sessionCookieValues.set(rc.name, rc.value);
    }

    const fullBody = buildMethodBody(false);
    const compactBody = buildMethodBody(true);
    const outDefs = stepOutputDefs.get(step.stepNumber) || [];

    const methodCode = `def ${funcName}(self):\n${indentLines(fullBody.lines, 4)}`;
    const compactMethodCode = `def ${funcName}(self):\n${indentLines(compactBody.lines, 4)}`;

    stepArtifacts.push({
      stepNumber: step.stepNumber,
      funcName,
      inputBindings,
      sharedConstSources,
      outputVars: outDefs,
      sessionManagedCookies,
      explicitCookies,
      methodCode,
      compactMethodCode,
      hasOmittedKnownParams: compactBody.omittedCount > 0,
    });
  }

  // Assemble complete Python Class
  const targetStep = analysis.steps[analysis.steps.length - 1];
  const className = toPascalClassName(targetStep?.entry.url || '');

  const hasPollingStep = analysis.steps.some((s) => Boolean(s.polling));

  const classLines: string[] = [];
  if (importsUsed.base64) {
    classLines.push('import base64');
  }
  if (importsUsed.json) {
    classLines.push('import json');
  }
  if (hasPollingStep) {
    classLines.push('import time');
  }
  if (importsUsed.quote) {
    classLines.push('from urllib.parse import quote');
  }
  if (target === 'curl_cffi') {
    classLines.push('from curl_cffi import requests');
  } else {
    classLines.push('import requests');
  }
  if (logStyle === 'loguru') {
    classLines.push('from loguru import logger');
  }

  classLines.push('');
  classLines.push('');
  classLines.push(`class ${className}:`);
  classLines.push('    def __init__(self, session=None):');
  if (target === 'curl_cffi') {
    classLines.push('        self.session = session or requests.Session(impersonate="chrome")');
  } else {
    classLines.push('        self.session = session or requests.Session()');
  }
  if (sharedSessionHeaders.size > 0) {
    classLines.push('        self.session.headers.update({');
    for (const { name, value } of sharedSessionHeaders.values()) {
      classLines.push(`            ${JSON.stringify(name)}: ${JSON.stringify(value)},`);
    }
    classLines.push('        })');
  }

  for (const art of stepArtifacts) {
    classLines.push('');
    classLines.push(indentLines(art.methodCode.split('\n'), 4));
  }

  classLines.push('');
  classLines.push('    def main(self):');
  for (const art of stepArtifacts) {
    classLines.push(`        self.${art.funcName}()`);
  }

  classLines.push('');
  classLines.push('');
  classLines.push('if __name__ == "__main__":');
  if (target === 'curl_cffi') {
    classLines.push('    session = requests.Session(impersonate="chrome")');
  } else {
    classLines.push('    session = requests.Session()');
  }
  classLines.push(`    flow = ${className}(session)`);
  classLines.push('    flow.main()');

  return {
    className,
    steps: stepArtifacts,
    fullClassCode: classLines.join('\n'),
  };
}
