import { parse } from '@babel/parser';
import generateModule from '@babel/generator';
import * as t from '@babel/types';
import type { AstPlugin, PluginExecutionFeedback } from './jsDeobPlugins';

export type { AstPlugin, PluginExecutionFeedback };

// Handle both ESM default and CJS interop for @babel/generator across Vite and tsx
const generate: typeof generateModule =
  typeof generateModule === 'function'
    ? generateModule
    : (generateModule as unknown as { default: typeof generateModule }).default;

export interface DeobfuscateOptions {
  decodeLiterals: boolean;
  restoreStringArray: boolean;
  foldConstants: boolean;
  inlineProxyObjects: boolean;
  unflattenControlFlow: boolean;
  removeDeadCode: boolean;
  bracketToDot: boolean;
  splitSequenceExpr: boolean;
  renameHexVars: boolean;
  targetDecoders?: string;
  plugins?: AstPlugin[];
}

export const DEFAULT_DEOBFUSCATE_OPTIONS: DeobfuscateOptions = {
  decodeLiterals: true,
  restoreStringArray: true,
  foldConstants: true,
  inlineProxyObjects: true,
  unflattenControlFlow: true,
  removeDeadCode: true,
  bracketToDot: true,
  splitSequenceExpr: true,
  renameHexVars: false,
  targetDecoders: '',
};

export interface DeobfuscateStats {
  rounds: number;
  decodedLiterals: number;
  stringArrayCalls: number;
  foldedConstants: number;
  inlinedProxies: number;
  unflattenedFlows: number;
  removedDeadBranches: number;
  bracketToDot: number;
  splitSequences: number;
  renamedVars: number;
  elapsedMs: number;
}

export interface CryptoHint {
  keyword: string;
  category: 'crypto' | 'sign' | 'auth' | 'anti-debug';
  line: number;
  snippet: string;
}

export interface DecoderFeedback {
  name: string;
  status: 'ok' | 'not-found' | 'sandbox-error' | 'no-calls';
  replaced: number;
  detail?: string;
}

export interface DecoderCandidate {
  name: string;
  calls: number;
  hasDef: boolean;
}

export interface DeobfuscateResult {
  ok: boolean;
  code: string;
  error?: string;
  stats: DeobfuscateStats;
  cryptoHints: CryptoHint[];
  decoderFeedback: DecoderFeedback[];
  decoderCandidates: DecoderCandidate[];
  pluginFeedback: PluginExecutionFeedback[];
}

const VALID_JS_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const JS_RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for',
  'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with',
  'yield', 'let', 'static', 'await', 'implements', 'interface', 'package', 'private',
  'protected', 'public',
]);

function isSafeDotProp(name: string): boolean {
  return VALID_JS_IDENT.test(name) && !JS_RESERVED.has(name);
}

/**
 * Generic bottom-up / top-down AST visitor with in-place node replacement.
 */
function visitNode(
  node: t.Node | null | undefined,
  visitors: {
    enter?: (node: t.Node) => t.Node | null | void;
    exit?: (node: t.Node) => t.Node | null | void;
  }
): t.Node | null | undefined {
  if (!node || typeof node !== 'object' || !('type' in node)) return node;

  let current: t.Node = node;
  if (visitors.enter) {
    const replaced = visitors.enter(current);
    if (replaced === null) return null;
    if (replaced && replaced !== current) current = replaced;
  }

  const keys = t.VISITOR_KEYS[current.type];
  if (keys) {
    const rec = current as unknown as Record<string, unknown>;
    for (const key of keys) {
      const child = rec[key];
      if (Array.isArray(child)) {
        const nextArr: unknown[] = [];
        let changed = false;
        for (const item of child) {
          if (item && typeof item === 'object' && 'type' in item) {
            const res = visitNode(item as t.Node, visitors);
            if (res === null) {
              changed = true;
              continue;
            }
            if (res !== item) changed = true;
            nextArr.push(res);
          } else {
            nextArr.push(item);
          }
        }
        if (changed) rec[key] = nextArr;
      } else if (child && typeof child === 'object' && 'type' in child) {
        const res = visitNode(child as t.Node, visitors);
        if (res !== child) {
          rec[key] = res ?? null;
        }
      }
    }
  }

  if (visitors.exit) {
    const replaced = visitors.exit(current);
    if (replaced === null) return null;
    if (replaced && replaced !== current) current = replaced;
  }

  return current;
}

function makeLiteralNode(val: unknown): t.Expression | null {
  if (typeof val === 'string') return t.stringLiteral(val);
  if (typeof val === 'boolean') return t.booleanLiteral(val);
  if (val === null) return t.nullLiteral();
  if (val === undefined) return t.identifier('undefined');
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null;
    if (val < 0) return t.unaryExpression('-', t.numericLiteral(-val));
    return t.numericLiteral(val);
  }
  return null;
}

function extractStaticValue(node: t.Node | null | undefined): { ok: true; value: unknown } | { ok: false } {
  if (!node) return { ok: false };
  if (t.isStringLiteral(node)) return { ok: true, value: node.value };
  if (t.isNumericLiteral(node)) return { ok: true, value: node.value };
  if (t.isBooleanLiteral(node)) return { ok: true, value: node.value };
  if (t.isNullLiteral(node)) return { ok: true, value: null };
  if (t.isIdentifier(node) && node.name === 'undefined') return { ok: true, value: undefined };
  if (t.isTemplateLiteral(node) && node.expressions.length === 0 && node.quasis.length === 1) {
    return { ok: true, value: node.quasis[0].value.cooked ?? node.quasis[0].value.raw };
  }
  if (t.isUnaryExpression(node)) {
    const inner = extractStaticValue(node.argument);
    if (node.operator === 'void' && inner.ok) return { ok: true, value: undefined };
    if (node.operator === '!' && t.isArrayExpression(node.argument) && node.argument.elements.length === 0) {
      return { ok: true, value: false }; // ![] === false
    }
    if (!inner.ok) return { ok: false };
    const v = inner.value;
    switch (node.operator) {
      case '-':
        return { ok: true, value: -(v as number) };
      case '+':
        return { ok: true, value: +(v as number) };
      case '!':
        return { ok: true, value: !v };
      case '~':
        return { ok: true, value: ~(v as number) };
      case 'typeof':
        return { ok: true, value: typeof v };
      default:
        return { ok: false };
    }
  }
  return { ok: false };
}

/**
 * Pass 1: Decode \xNN / \uNNNN / 0xNN literals by stripping `extra.raw`
 */
function passDecodeLiterals(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;
  visitNode(ast, {
    enter(node) {
      if (t.isStringLiteral(node) && node.extra && typeof node.extra.raw === 'string') {
        if (/\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]+\}/.test(node.extra.raw)) {
          delete node.extra;
          stats.decodedLiterals++;
          changed = true;
        }
      } else if (t.isNumericLiteral(node) && node.extra && typeof node.extra.raw === 'string') {
        if (/^0[xXbBoO]/.test(node.extra.raw)) {
          delete node.extra;
          stats.decodedLiterals++;
          changed = true;
        }
      } else if (t.isTemplateLiteral(node) && node.expressions.length === 0 && node.quasis.length === 1) {
        const val = node.quasis[0].value.cooked;
        if (typeof val === 'string' && !val.includes('\n')) {
          stats.decodedLiterals++;
          changed = true;
          return t.stringLiteral(val);
        }
      }
    },
  });
  return changed;
}

/**
 * Pass 2: Universal String-Array + Rotation IIFE + Decoder (Plain, Offset, Base64, RC4, OB v4 wrappers)
 * Runs pure string-array setup in an isolated shadowed-global sandbox and replaces all static lookups!
 */
const DANGEROUS_GLOBALS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'importScripts',
  'navigator',
  'alert',
  'confirm',
  'prompt',
  'open',
  'close',
  'postMessage',
  'eval',
  'Function',
  'ActiveXObject',
]);

const DANGEROUS_SANDBOX_REGEX =
  /\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|importScripts|navigator|alert|confirm|prompt|open|close|postMessage|eval|Function)\b|\bdocument\s*\.\s*(?:write|cookie|createElement|body)|\bwindow\s*\.\s*(?:location|open|fetch)/;

function hasDangerousSandboxNode(root: t.Node): boolean {
  let dangerous = false;
  const walk = (node: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
    if (dangerous || !node || typeof node !== 'object' || !('type' in node)) return;

    if (t.isIdentifier(node)) {
      const isNonComputedProp =
        parent &&
        ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
          (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key'));
      if (!isNonComputedProp && DANGEROUS_GLOBALS.has(node.name)) {
        dangerous = true;
        return;
      }
    }

    if (t.isMemberExpression(node) && t.isIdentifier(node.object)) {
      const obj = node.object.name;
      const prop = !node.computed && t.isIdentifier(node.property)
        ? node.property.name
        : node.computed && t.isStringLiteral(node.property)
          ? node.property.value
          : '';
      if (obj === 'document' && ['write', 'cookie', 'createElement', 'body'].includes(prop)) {
        dangerous = true;
        return;
      }
      if (obj === 'window' && ['location', 'open', 'fetch', 'eval'].includes(prop)) {
        dangerous = true;
        return;
      }
    }

    const keys = t.VISITOR_KEYS[node.type];
    if (!keys) return;
    const rec = node as unknown as Record<string, unknown>;
    for (const k of keys) {
      const child = rec[k];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && 'type' in item) {
            walk(item as t.Node, node, k);
          }
        }
      } else if (child && typeof child === 'object' && 'type' in child) {
        walk(child as t.Node, node, k);
      }
    }
  };
  walk(root);
  return dangerous;
}

function isStringArrayExpr(node: t.Node | null | undefined, minLen = 3): boolean {
  if (!node) return false;
  if (t.isArrayExpression(node) && node.elements.length >= minLen) {
    let strCount = 0;
    for (const el of node.elements) {
      if (!el) return false;
      if (t.isStringLiteral(el)) {
        strCount++;
      } else if (!t.isNumericLiteral(el) && !t.isBooleanLiteral(el) && !t.isNullLiteral(el)) {
        return false;
      }
    }
    return strCount >= minLen && strCount / node.elements.length >= 0.8;
  }
  // Packed string table: "foo|bar|baz".split("|")
  if (
    t.isCallExpression(node) &&
    t.isMemberExpression(node.callee) &&
    t.isStringLiteral(node.callee.object) &&
    ((!node.callee.computed && t.isIdentifier(node.callee.property, { name: 'split' })) ||
      (node.callee.computed && t.isStringLiteral(node.callee.property, { value: 'split' }))) &&
    node.arguments.length === 1 &&
    t.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].value.length > 0
  ) {
    const parts = node.callee.object.value.split(node.arguments[0].value);
    return parts.length >= minLen;
  }
  return false;
}

function containsStringArrayExpr(root: t.Node, minLen = 3): boolean {
  let found = false;
  visitNode(root, {
    enter(n) {
      if (!found && isStringArrayExpr(n, minLen)) {
        found = true;
      }
    },
  });
  return found;
}

function hasSideEffectfulNonDecoderRef(root: t.Node): boolean {
  const forbidden = new Set(['console', 'Date', 'setTimeout', 'setInterval', 'Promise', 'Symbol', 'Intl']);
  let hit = false;
  visitNode(root, {
    enter(n) {
      if (hit) return;
      if (t.isIdentifier(n) && forbidden.has(n.name)) {
        hit = true;
      }
    },
  });
  return hit;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const JS_BUILTIN_GLOBALS = new Set([
  'Array', 'Object', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'Date', 'RegExp',
  'JSON', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Proxy', 'Reflect', 'Intl',
  'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray',
  'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'decodeURI', 'decodeURIComponent',
  'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'atob', 'btoa',
  'undefined', 'NaN', 'Infinity', 'arguments', 'this', 'console',
  'window', 'self', 'globalThis', 'document', 'navigator', 'location',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'require', 'module', 'exports',
]);

function createSafeSandboxWindow(): Record<string, unknown> {
  const safeAtob =
    typeof globalThis.atob === 'function'
      ? (s: string) => globalThis.atob(s)
      : (s: string) => Buffer.from(s, 'base64').toString('binary');
  const safeBtoa =
    typeof globalThis.btoa === 'function'
      ? (s: string) => globalThis.btoa(s)
      : (s: string) => Buffer.from(s, 'binary').toString('base64');

  const shim: Record<string, unknown> = {
    atob: safeAtob,
    btoa: safeBtoa,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    decodeURI,
    decodeURIComponent,
    encodeURI,
    encodeURIComponent,
    escape,
    unescape,
    String,
    Number,
    Boolean,
    Array,
    Object,
    Math,
    Date,
    RegExp,
    JSON,
    Map,
    Set,
    Error,
    TypeError,
    RangeError,
    ArrayBuffer,
    DataView,
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
  };
  shim.window = shim;
  shim.self = shim;
  shim.globalThis = shim;
  return shim;
}

/**
 * Injects an iteration guard into every loop inside setup code so broken rotation IIFEs
 * can never hang the browser tab.
 */
function instrumentCodeWithLoopGuard(code: string, maxIterations = 250_000): string {
  try {
    const parsed = parse(code, {
      sourceType: 'script',
      allowReturnOutsideFunction: true,
      errorRecovery: true,
    });
    const makeGuardStmt = () =>
      t.ifStatement(
        t.binaryExpression(
          '>',
          t.updateExpression('++', t.identifier('__hb_loop_guard__'), true),
          t.numericLiteral(maxIterations)
        ),
        t.throwStatement(t.newExpression(t.identifier('Error'), [t.stringLiteral('循环次数超限（已安全中断防卡死）')]))
      );

    visitNode(parsed, {
      enter(node) {
        if (
          t.isWhileStatement(node) ||
          t.isDoWhileStatement(node) ||
          t.isForStatement(node) ||
          t.isForInStatement(node) ||
          t.isForOfStatement(node)
        ) {
          if (t.isBlockStatement(node.body)) {
            node.body.body.unshift(makeGuardStmt());
          } else {
            node.body = t.blockStatement([makeGuardStmt(), node.body]);
          }
        }
      },
    });
    return generate(parsed, { comments: false, compact: false }).code;
  } catch {
    return code;
  }
}

function evalSetupInSandboxDetailed(
  setupCode: string,
  exportedNames: string[]
): { ok: true; exports: Record<string, unknown> } | { ok: false; error: string } {
  const guardedCode = instrumentCodeWithLoopGuard(setupCode);
  const sandboxWindow = createSafeSandboxWindow();
  const returnObj = exportedNames
    .map((n) => `${JSON.stringify(n)}: typeof ${n} !== 'undefined' ? ${n} : undefined`)
    .join(', ');

  const runWithStrict = (strictPrefix: string) => {
    const factory = new Function(
      'window',
      'document',
      'globalThis',
      'self',
      'fetch',
      'XMLHttpRequest',
      'localStorage',
      'sessionStorage',
      'navigator',
      'location',
      'atob',
      'btoa',
      `${strictPrefix}let __hb_loop_guard__ = 0;\n${guardedCode}\nreturn { ${returnObj} };`
    );
    return factory(
      sandboxWindow,
      undefined,
      sandboxWindow,
      sandboxWindow,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      sandboxWindow.atob,
      sandboxWindow.btoa
    ) as Record<string, unknown>;
  };

  try {
    return { ok: true, exports: runWithStrict('"use strict";\n') };
  } catch (err) {
    // Fallback without strict mode ONLY if strict-only construct (like arguments.callee) threw,
    // still keeping shadowed globals & loop guard active
    const msg = err instanceof Error ? err.message : String(err);
    if (/callee|caller|strict mode/i.test(msg)) {
      try {
        return { ok: true, exports: runWithStrict('') };
      } catch (err2) {
        return { ok: false, error: err2 instanceof Error ? err2.message : String(err2) };
      }
    }
    return { ok: false, error: msg };
  }
}

function evalSetupInSandbox(setupCode: string, exportedNames: string[]): Record<string, unknown> | null {
  const res = evalSetupInSandboxDetailed(setupCode, exportedNames);
  return res.ok ? res.exports : null;
}

function passRestoreStringArray(ast: t.File, stats: DeobfuscateStats): boolean {
  let anyChanged = false;

  const processScopeBody = (body: t.Statement[]): boolean => {
    if (body.length === 0) return false;

    interface SetupCandidate {
      kind: 'external-array' | 'self-contained';
      primaryName: string;
      primaryStmtIdx: number;
      primaryNode: t.Node; // Statement or VariableDeclarator
      isMultiDeclVar: boolean;
      varKind?: 'var' | 'let' | 'const';
    }

    const candidates: SetupCandidate[] = [];

    // Step A: Scan ALL statements in this block/scope (handles top-level, IIFEs, webpack modules, hoisted bottom-of-file decoders!)
    for (let i = 0; i < body.length; i++) {
      const stmt = body[i];

      if (t.isVariableDeclaration(stmt)) {
        const isMulti = stmt.declarations.length > 1;
        for (const decl of stmt.declarations) {
          if (!t.isIdentifier(decl.id) || !decl.init) continue;
          // Pattern 1: var/const/let arr = ['a', 'b', ...] or "a|b|c".split("|")
          if (isStringArrayExpr(decl.init, 3)) {
            candidates.push({
              kind: 'external-array',
              primaryName: decl.id.name,
              primaryStmtIdx: i,
              primaryNode: isMulti ? decl : stmt,
              isMultiDeclVar: isMulti,
              varKind: stmt.kind as 'var' | 'let' | 'const',
            });
            continue;
          }
          // Pattern 4a: IIFE closure decoder: var apw = (function() { var a = [...]; return function(i){...}; })();
          if (
            t.isCallExpression(decl.init) &&
            (t.isFunctionExpression(decl.init.callee) || t.isArrowFunctionExpression(decl.init.callee)) &&
            containsStringArrayExpr(decl.init, 3) &&
            !hasDangerousSandboxNode(decl.init) &&
            !hasSideEffectfulNonDecoderRef(decl.init)
          ) {
            const codeLen = generate(decl.init, { compact: true }).code.length;
            if (codeLen < 250_000) {
              candidates.push({
                kind: 'self-contained',
                primaryName: decl.id.name,
                primaryStmtIdx: i,
                primaryNode: isMulti ? decl : stmt,
                isMultiDeclVar: isMulti,
                varKind: stmt.kind as 'var' | 'let' | 'const',
              });
            }
          }
        }
      } else if (t.isFunctionDeclaration(stmt) && stmt.id) {
        if (stmt.params.length === 0) {
          // Pattern 2: OB v4 self-redefining array function: function _arr() { const a = [...]; _arr = () => a; return _arr(); }
          if (containsStringArrayExpr(stmt, 3) && !hasDangerousSandboxNode(stmt)) {
            const fnCode = generate(stmt, { compact: true }).code;
            if (fnCode.length < 250_000) {
              candidates.push({
                kind: 'external-array',
                primaryName: stmt.id.name,
                primaryStmtIdx: i,
                primaryNode: stmt,
                isMultiDeclVar: false,
              });
            }
          }
        } else if (stmt.params.length >= 1 && stmt.params.length <= 4) {
          // Pattern 4b: Single self-contained decoder function:
          // function apw(n) { var a = [...]; apw = function(i) { return a[i - 10]; }; return apw(n); }
          // or function apw(n) { var a = [... (len >= 5)]; return a[n]; }
          const fnCode = generate(stmt, { compact: true }).code;
          if (fnCode.length < 250_000 && !hasDangerousSandboxNode(stmt) && !hasSideEffectfulNonDecoderRef(stmt)) {
            const selfRedefines = new RegExp(`\\b${escapeRegExp(stmt.id.name)}\\s*=\\s*function\\b`).test(fnCode);
            if (containsStringArrayExpr(stmt, selfRedefines ? 3 : 5)) {
              candidates.push({
                kind: 'self-contained',
                primaryName: stmt.id.name,
                primaryStmtIdx: i,
                primaryNode: stmt,
                isMultiDeclVar: false,
              });
            }
          }
        }
      }
    }

    if (candidates.length === 0) return false;

    for (const cand of candidates) {
      const setupNodes = new Set<t.Node>([cand.primaryNode]);
      const setupParts: Array<{ order: number; code: string; node: t.Node }> = [
        {
          order: cand.primaryStmtIdx,
          code: cand.isMultiDeclVar
            ? `${cand.varKind || 'var'} ${generate(cand.primaryNode).code};`
            : generate(cand.primaryNode).code,
          node: cand.primaryNode,
        },
      ];
      const decoderNames = new Set<string>(cand.kind === 'self-contained' ? [cand.primaryName] : []);

      // Step B: For external-array candidates, scan the FULL block for decoder(s) and rotation IIFE(s)
      if (cand.kind === 'external-array') {
        const arrRefRegex = new RegExp(`\\b${escapeRegExp(cand.primaryName)}\\b`);

        // First pass: find primary decoder functions referencing `cand.primaryName`
        for (let i = 0; i < body.length; i++) {
          if (i === cand.primaryStmtIdx) continue;
          const stmt = body[i];

          if (t.isFunctionDeclaration(stmt) && stmt.id && stmt.params.length >= 1 && stmt.params.length <= 4) {
            const stmtCode = generate(stmt, { compact: true }).code;
            if (stmtCode.length <= 80_000 && arrRefRegex.test(stmtCode) && !hasDangerousSandboxNode(stmt)) {
              setupNodes.add(stmt);
              setupParts.push({ order: i, code: generate(stmt).code, node: stmt });
              decoderNames.add(stmt.id.name);
            }
          } else if (t.isVariableDeclaration(stmt)) {
            const isMulti = stmt.declarations.length > 1;
            for (const d of stmt.declarations) {
              if (
                t.isIdentifier(d.id) &&
                (t.isFunctionExpression(d.init) || t.isArrowFunctionExpression(d.init)) &&
                d.init.params.length >= 1 &&
                d.init.params.length <= 4
              ) {
                const declCode = generate(d, { compact: true }).code;
                if (declCode.length <= 80_000 && arrRefRegex.test(declCode) && !hasDangerousSandboxNode(d)) {
                  const targetNode = isMulti ? d : stmt;
                  setupNodes.add(targetNode);
                  setupParts.push({
                    order: i,
                    code: isMulti ? `${stmt.kind} ${generate(d).code};` : generate(stmt).code,
                    node: targetNode,
                  });
                  decoderNames.add(d.id.name);
                }
              }
            }
          }
        }

        // Second pass: find rotation IIFE(s) referencing `cand.primaryName` or any discovered decoder
        const decoderRegexes = Array.from(decoderNames).map((dn) => new RegExp(`\\b${escapeRegExp(dn)}\\b`));
        for (let i = 0; i < body.length; i++) {
          if (i === cand.primaryStmtIdx) continue;
          const stmt = body[i];
          if (!t.isExpressionStatement(stmt)) continue;

          const expr = t.isUnaryExpression(stmt.expression) ? stmt.expression.argument : stmt.expression;
          if (!t.isCallExpression(expr)) continue;
          if (!t.isFunctionExpression(expr.callee) && !t.isArrowFunctionExpression(expr.callee)) continue;

          const stmtCode = generate(stmt, { compact: true }).code;
          if (stmtCode.length > 80_000) continue;
          const refsArrOrDec = arrRefRegex.test(stmtCode) || decoderRegexes.some((rx) => rx.test(stmtCode));
          if (!refsArrOrDec) continue;

          if ((stmtCode.includes('push') && stmtCode.includes('shift')) || stmtCode.includes('splice') || stmtCode.includes('reverse')) {
            if (!hasDangerousSandboxNode(stmt)) {
              setupNodes.add(stmt);
              setupParts.push({ order: i, code: generate(stmt).code, node: stmt });
            }
          }
        }
      }

      if (setupParts.some((p) => hasDangerousSandboxNode(p.node))) {
        continue;
      }

      // Order declarations before rotation IIFEs if var/const array appeared after a hoisted IIFE, otherwise preserve source order
      setupParts.sort((a, b) => {
        const aIsExpr = t.isExpressionStatement(a.node) ? 1 : 0;
        const bIsExpr = t.isExpressionStatement(b.node) ? 1 : 0;
        if (aIsExpr !== bIsExpr) return aIsExpr - bIsExpr;
        return a.order - b.order;
      });

      const fullSetupCode = setupParts.map((p) => p.code).join('\n');
      const exportedNames = Array.from(new Set([cand.primaryName, ...Array.from(decoderNames)]));
      const sandboxExports = evalSetupInSandbox(fullSetupCode, exportedNames);
      if (!sandboxExports) continue;

      const callableMap = new Map<string, (...args: unknown[]) => unknown>();
      for (const dn of decoderNames) {
        const fn = sandboxExports[dn];
        if (typeof fn === 'function') {
          callableMap.set(dn, fn as (...args: unknown[]) => unknown);
        }
      }

      // Discover decoder aliases AND pure offset/reordered wrapper functions inside this scope (up to 4 layers deep!)
      const aliasOrWrapperNodes = new Set<t.Node>();

      const tryRegisterWrapper = (
        name: string,
        params: Array<t.Identifier | t.Pattern | t.RestElement>,
        innerCall: t.CallExpression,
        ownerNode: t.Node
      ): boolean => {
        if (callableMap.has(name)) return false;
        if (!params.every((p) => t.isIdentifier(p))) return false;
        if (!t.isIdentifier(innerCall.callee)) return false;
        const targetFn = callableMap.get(innerCall.callee.name);
        if (!targetFn) return false;
        const paramNames = (params as t.Identifier[]).map((p) => p.name);
        const argExprCodes = innerCall.arguments.map((a) => generate(a).code);
        if (!argExprCodes.every((c) => !DANGEROUS_SANDBOX_REGEX.test(c) && c.length < 120)) return false;
        try {
          const wrapperFactory = new Function(
            '__target__',
            `return function(${paramNames.join(', ')}) { return __target__(${argExprCodes.join(', ')}); };`
          );
          callableMap.set(name, wrapperFactory(targetFn) as (...args: unknown[]) => unknown);
          aliasOrWrapperNodes.add(ownerNode);
          return true;
        } catch {
          return false;
        }
      };

      for (let layer = 0; layer < 4; layer++) {
        let foundNew = false;
        for (const stmt of body) {
          if (setupNodes.has(stmt)) continue;
          visitNode(stmt, {
            enter(node) {
              if (setupNodes.has(node)) return;
              // Alias variable: `const x = apw`
              if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && t.isIdentifier(node.init)) {
                const targetFn = callableMap.get(node.init.name);
                if (targetFn && !callableMap.has(node.id.name)) {
                  callableMap.set(node.id.name, targetFn);
                  aliasOrWrapperNodes.add(node);
                  foundNew = true;
                }
              }
              // Variable-assigned wrapper: `const w = (a, b) => apw(b - 10)` or `var w = function(a, b) { return apw(b - 10); }`
              if (
                t.isVariableDeclarator(node) &&
                t.isIdentifier(node.id) &&
                (t.isFunctionExpression(node.init) || t.isArrowFunctionExpression(node.init))
              ) {
                let innerCall: t.CallExpression | null = null;
                if (t.isCallExpression(node.init.body)) {
                  innerCall = node.init.body;
                } else if (
                  t.isBlockStatement(node.init.body) &&
                  node.init.body.body.length === 1 &&
                  t.isReturnStatement(node.init.body.body[0]) &&
                  t.isCallExpression(node.init.body.body[0].argument)
                ) {
                  innerCall = node.init.body.body[0].argument;
                }
                if (innerCall && tryRegisterWrapper(node.id.name, node.init.params, innerCall, node)) {
                  foundNew = true;
                }
              }
              // FunctionDeclaration wrapper: `function w(a, b) { return apw(b - 10, a); }`
              if (
                t.isFunctionDeclaration(node) &&
                node.id &&
                node.body.body.length === 1 &&
                t.isReturnStatement(node.body.body[0]) &&
                t.isCallExpression(node.body.body[0].argument)
              ) {
                if (tryRegisterWrapper(node.id.name, node.params, node.body.body[0].argument, node)) {
                  foundNew = true;
                }
              }
            },
          });
        }
        if (!foundNew) break;
      }

      // Direct array value (for `arr[0x2]` lookups when external array)
      const rawArrayVal =
        cand.kind === 'external-array'
          ? Array.isArray(sandboxExports[cand.primaryName])
            ? (sandboxExports[cand.primaryName] as unknown[])
            : typeof sandboxExports[cand.primaryName] === 'function'
              ? (() => {
                  try {
                    const res = (sandboxExports[cand.primaryName] as () => unknown)();
                    return Array.isArray(res) ? res : null;
                  } catch {
                    return null;
                  }
                })()
              : null
          : null;

      let replacedCount = 0;

      // Replace static decoder calls & direct array lookups everywhere in this scope outside setup nodes
      for (let i = 0; i < body.length; i++) {
        if (setupNodes.has(body[i])) continue;
        visitNode(body[i], {
          exit(node) {
            if (setupNodes.has(node) || aliasOrWrapperNodes.has(node)) return;

            // Decoder call: `apw(403)` or `_0xdec(0x12, 'abc')`
            if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
              const fn = callableMap.get(node.callee.name);
              if (fn && node.arguments.length >= 1) {
                const staticArgs: unknown[] = [];
                let allStatic = true;
                for (const arg of node.arguments) {
                  const ext = extractStaticValue(arg);
                  if (!ext.ok) {
                    allStatic = false;
                    break;
                  }
                  staticArgs.push(ext.value);
                }
                if (allStatic) {
                  try {
                    const decoded = fn(...staticArgs);
                    if (typeof decoded === 'string') {
                      replacedCount++;
                      stats.stringArrayCalls++;
                      return t.stringLiteral(decoded);
                    }
                  } catch {
                    // leave untouched
                  }
                }
              }
            }

            // Direct array lookup: `arr[0x2]`
            if (
              rawArrayVal &&
              t.isMemberExpression(node) &&
              node.computed &&
              t.isIdentifier(node.object) &&
              node.object.name === cand.primaryName
            ) {
              const idxVal = extractStaticValue(node.property);
              if (idxVal.ok && typeof idxVal.value === 'number' && Number.isInteger(idxVal.value)) {
                const item = rawArrayVal[idxVal.value];
                if (typeof item === 'string') {
                  replacedCount++;
                  stats.stringArrayCalls++;
                  return t.stringLiteral(item);
                }
              }
            }
          },
        });
      }

      if (replacedCount > 0) {
        anyChanged = true;

        // Check if any setup/alias/wrapper identifier is still referenced in actual business code of this scope
        const allNameSet = new Set<string>([cand.primaryName, ...Array.from(callableMap.keys())]);
        let stillUsed = false;

        const checkRefs = (node: t.Node | null | undefined) => {
          if (stillUsed || !node || typeof node !== 'object' || !('type' in node)) return;
          if (setupNodes.has(node) || aliasOrWrapperNodes.has(node)) return;
          if (t.isIdentifier(node) && allNameSet.has(node.name)) {
            stillUsed = true;
            return;
          }
          const keys = t.VISITOR_KEYS[node.type];
          if (!keys) return;
          const rec = node as unknown as Record<string, unknown>;
          for (const k of keys) {
            const child = rec[k];
            if (Array.isArray(child)) {
              for (const item of child) {
                if (item && typeof item === 'object' && 'type' in item) checkRefs(item as t.Node);
              }
            } else if (child && typeof child === 'object' && 'type' in child) {
              checkRefs(child as t.Node);
            }
          }
        };

        for (const stmt of body) {
          checkRefs(stmt);
          if (stillUsed) break;
        }

        if (!stillUsed) {
          // Prune dead setup nodes (full statements or individual declarators) and alias/wrapper nodes
          for (let i = body.length - 1; i >= 0; i--) {
            if (setupNodes.has(body[i]) || aliasOrWrapperNodes.has(body[i])) {
              body.splice(i, 1);
            } else {
              visitNode(body[i], {
                exit(node) {
                  if (setupNodes.has(node) || aliasOrWrapperNodes.has(node)) return null;
                  if (t.isVariableDeclaration(node) && node.declarations.length === 0) return null;
                },
              });
              if (t.isVariableDeclaration(body[i]) && (body[i] as t.VariableDeclaration).declarations.length === 0) {
                body.splice(i, 1);
              }
            }
          }
          // Return immediately so next fixpoint round re-scans cleanly after body mutation
          return true;
        }
      }
    }

    return anyChanged;
  };

  // Run on top-level Program AND every BlockStatement (IIFEs, webpack modules, UMD wrappers, nested scopes!)
  if (processScopeBody(ast.program.body)) {
    anyChanged = true;
  }
  visitNode(ast, {
    enter(node) {
      if (t.isBlockStatement(node)) {
        if (processScopeBody(node.body)) {
          anyChanged = true;
        }
      }
    },
  });

  return anyChanged;
}

/**
 * Pass 3: Constant folding (binary/unary/logical ops, string concat, String.fromCharCode, atob, decodeURIComponent)
 */
function passFoldConstants(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  visitNode(ast, {
    exit(node) {
      // Binary expressions: 'a' + 'b', 10 * 2 + 5, 'x' === 'x', etc.
      if (t.isBinaryExpression(node)) {
        const left = extractStaticValue(node.left);
        const right = extractStaticValue(node.right);
        if (left.ok && right.ok) {
          const l = left.value as any;
          const r = right.value as any;
          let result: unknown;
          let valid = true;
          switch (node.operator) {
            case '+': result = l + r; break;
            case '-': result = l - r; break;
            case '*': result = l * r; break;
            case '/': result = r !== 0 ? l / r : NaN; break;
            case '%': result = r !== 0 ? l % r : NaN; break;
            case '**': result = l ** r; break;
            case '|': result = l | r; break;
            case '&': result = l & r; break;
            case '^': result = l ^ r; break;
            case '<<': result = l << r; break;
            case '>>': result = l >> r; break;
            case '>>>': result = l >>> r; break;
            case '==': result = l == r; break;
            case '!=': result = l != r; break;
            case '===': result = l === r; break;
            case '!==': result = l !== r; break;
            case '<': result = l < r; break;
            case '<=': result = l <= r; break;
            case '>': result = l > r; break;
            case '>=': result = l >= r; break;
            default: valid = false;
          }
          if (valid) {
            const lit = makeLiteralNode(result);
            if (lit) {
              stats.foldedConstants++;
              changed = true;
              return lit;
            }
          }
        }
      }

      // Unary expressions: !![] -> true, ![] -> false, !0 -> true, !1 -> false, -(-5) -> 5
      if (t.isUnaryExpression(node)) {
        // Avoid folding simple negative numbers like `-5` infinitely
        if (node.operator === '-' && t.isNumericLiteral(node.argument)) return;
        const ext = extractStaticValue(node);
        if (ext.ok) {
          const lit = makeLiteralNode(ext.value);
          if (lit) {
            stats.foldedConstants++;
            changed = true;
            return lit;
          }
        }
      }

      // Static built-in calls: String.fromCharCode(...), atob("..."), decodeURIComponent("...")
      if (t.isCallExpression(node)) {
        // String.fromCharCode(104, 105)
        if (
          t.isMemberExpression(node.callee) &&
          t.isIdentifier(node.callee.object, { name: 'String' }) &&
          ((!node.callee.computed && t.isIdentifier(node.callee.property, { name: 'fromCharCode' })) ||
            (node.callee.computed && t.isStringLiteral(node.callee.property, { value: 'fromCharCode' }))) &&
          node.arguments.length > 0
        ) {
          const nums: number[] = [];
          let allNum = true;
          for (const a of node.arguments) {
            const ext = extractStaticValue(a);
            if (!ext.ok || typeof ext.value !== 'number') {
              allNum = false;
              break;
            }
            nums.push(ext.value);
          }
          if (allNum) {
            stats.foldedConstants++;
            changed = true;
            return t.stringLiteral(String.fromCharCode(...nums));
          }
        }

        // atob("aGVsbG8=") / decodeURIComponent("%61%62")
        if (t.isIdentifier(node.callee) && node.arguments.length === 1) {
          const arg = extractStaticValue(node.arguments[0]);
          if (arg.ok && typeof arg.value === 'string') {
            if (node.callee.name === 'atob') {
              try {
                const dec = atob(arg.value);
                if (/^[\x20-\x7E\r\n\t]*$/.test(dec)) {
                  stats.foldedConstants++;
                  changed = true;
                  return t.stringLiteral(dec);
                }
              } catch {
                // ignore
              }
            } else if (node.callee.name === 'decodeURIComponent') {
              try {
                const dec = decodeURIComponent(arg.value);
                stats.foldedConstants++;
                changed = true;
                return t.stringLiteral(dec);
              } catch {
                // ignore
              }
            }
          }
        }
      }
    },
  });

  return changed;
}

/**
 * Pass 4: Proxy Object / Junk Wrapper Inlining (OB `_0xobj = { 'abcde': 'str', 'fghij': function(a, b) { return a + b; } }`)
 */
type ProxyEntry =
  | { kind: 'literal'; node: t.Expression }
  | { kind: 'binary'; operator: t.BinaryExpression['operator']; paramA: number; paramB: number }
  | { kind: 'logical'; operator: t.LogicalExpression['operator']; paramA: number; paramB: number }
  | { kind: 'call'; fnParam: number; argParams: number[] };

function parseProxyObject(objExpr: t.ObjectExpression): { map: Map<string, ProxyEntry>; hasProxyFn: boolean; allStaticOrProxy: boolean } | null {
  if (objExpr.properties.length === 0) return null;
  const map = new Map<string, ProxyEntry>();
  let hasProxyFn = false;
  let allStaticOrProxy = true;

  for (const prop of objExpr.properties) {
    if (!t.isObjectProperty(prop) || prop.computed) {
      allStaticOrProxy = false;
      continue;
    }
    const keyName = t.isStringLiteral(prop.key)
      ? prop.key.value
      : t.isIdentifier(prop.key)
        ? prop.key.name
        : t.isNumericLiteral(prop.key)
          ? String(prop.key.value)
          : null;
    if (!keyName) {
      allStaticOrProxy = false;
      continue;
    }

    const staticVal = extractStaticValue(prop.value);
    if (
      staticVal.ok &&
      (typeof staticVal.value === 'string' ||
        typeof staticVal.value === 'number' ||
        typeof staticVal.value === 'boolean' ||
        staticVal.value === null)
    ) {
      const litNode = makeLiteralNode(staticVal.value);
      if (litNode) {
        map.set(keyName, { kind: 'literal', node: litNode });
        continue;
      }
    }

    if (
      (t.isFunctionExpression(prop.value) || t.isArrowFunctionExpression(prop.value)) &&
      prop.value.params.every((p) => t.isIdentifier(p))
    ) {
      const paramNames = (prop.value.params as t.Identifier[]).map((p) => p.name);
      const retExpr = t.isBlockStatement(prop.value.body)
        ? prop.value.body.body.length === 1 && t.isReturnStatement(prop.value.body.body[0])
          ? prop.value.body.body[0].argument
          : null
        : prop.value.body;

      if (retExpr) {
        if (t.isBinaryExpression(retExpr) && t.isIdentifier(retExpr.left) && t.isIdentifier(retExpr.right)) {
          const a = paramNames.indexOf(retExpr.left.name);
          const b = paramNames.indexOf(retExpr.right.name);
          if (a !== -1 && b !== -1) {
            map.set(keyName, { kind: 'binary', operator: retExpr.operator, paramA: a, paramB: b });
            hasProxyFn = true;
            continue;
          }
        }

        if (t.isLogicalExpression(retExpr) && t.isIdentifier(retExpr.left) && t.isIdentifier(retExpr.right)) {
          const a = paramNames.indexOf(retExpr.left.name);
          const b = paramNames.indexOf(retExpr.right.name);
          if (a !== -1 && b !== -1) {
            map.set(keyName, { kind: 'logical', operator: retExpr.operator, paramA: a, paramB: b });
            hasProxyFn = true;
            continue;
          }
        }

        if (
          t.isCallExpression(retExpr) &&
          t.isIdentifier(retExpr.callee) &&
          retExpr.arguments.every((a) => t.isIdentifier(a))
        ) {
          const fnParam = paramNames.indexOf(retExpr.callee.name);
          const argParams = (retExpr.arguments as t.Identifier[]).map((a) => paramNames.indexOf(a.name));
          if (fnParam !== -1 && argParams.every((idx) => idx !== -1)) {
            map.set(keyName, { kind: 'call', fnParam, argParams });
            hasProxyFn = true;
            continue;
          }
        }
      }
    }

    allStaticOrProxy = false;
  }

  return map.size > 0 ? { map, hasProxyFn, allStaticOrProxy } : null;
}

function passInlineProxyObjects(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  const processBlockStatements = (stmts: t.Statement[]) => {
    const proxies = new Map<
      string,
      { map: Map<string, ProxyEntry>; declNode: t.VariableDeclarator; stmtIdx: number; used: number }
    >();

    // Discover candidate proxy / constant-map objects (supports multi-declarator `var v4 = {...}, L = d, E = {...};`)
    stmts.forEach((stmt, idx) => {
      if (!t.isVariableDeclaration(stmt)) return;
      for (const decl of stmt.declarations) {
        if (!t.isIdentifier(decl.id) || !t.isObjectExpression(decl.init)) continue;
        const parsed = parseProxyObject(decl.init);
        if (!parsed) continue;

        const objName = decl.id.name;
        if (proxies.has(objName)) continue;

        // Verify `objName` is never mutated and (if pure literal map without proxy fns) never escapes as a whole object
        let mutated = false;
        let escapesWhole = false;

        const checkNode = (n: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
          if (mutated || !n || typeof n !== 'object' || !('type' in n)) return;
          if (n === decl) return;

          if (
            t.isAssignmentExpression(n) &&
            ((t.isIdentifier(n.left, { name: objName })) ||
              (t.isMemberExpression(n.left) && t.isIdentifier(n.left.object, { name: objName })))
          ) {
            mutated = true;
            return;
          }
          if (t.isUpdateExpression(n) && t.isMemberExpression(n.argument) && t.isIdentifier(n.argument.object, { name: objName })) {
            mutated = true;
            return;
          }
          if (t.isUnaryExpression(n, { operator: 'delete' }) && t.isMemberExpression(n.argument) && t.isIdentifier(n.argument.object, { name: objName })) {
            mutated = true;
            return;
          }
          if (t.isIdentifier(n, { name: objName })) {
            const isNonRef =
              parent &&
              ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
                (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
                (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key'));
            if (!isNonRef) {
              const isStaticMemberRead =
                parent &&
                t.isMemberExpression(parent) &&
                parentKey === 'object' &&
                ((!parent.computed && t.isIdentifier(parent.property)) ||
                  (parent.computed && (t.isStringLiteral(parent.property) || t.isNumericLiteral(parent.property))));
              if (!isStaticMemberRead) {
                escapesWhole = true;
              }
            }
          }

          const keys = t.VISITOR_KEYS[n.type];
          if (!keys) return;
          const rec = n as unknown as Record<string, unknown>;
          for (const k of keys) {
            const c = rec[k];
            if (Array.isArray(c)) {
              for (const item of c) {
                if (item && typeof item === 'object' && 'type' in item) checkNode(item as t.Node, n, k);
              }
            } else if (c && typeof c === 'object' && 'type' in c) {
              checkNode(c as t.Node, n, k);
            }
          }
        };

        for (let j = idx; j < stmts.length; j++) {
          checkNode(stmts[j]);
          if (mutated) break;
        }

        // Inline if never mutated AND either contains OB proxy fns OR is an internal constant-lookup map (never passed as whole object)
        if (!mutated && (parsed.hasProxyFn || !escapesWhole)) {
          proxies.set(objName, { map: parsed.map, declNode: decl, stmtIdx: idx, used: 0 });
        }
      }
    });

    if (proxies.size === 0) return;

    const declNodeToName = new Map<t.Node, string>();
    proxies.forEach((p, name) => declNodeToName.set(p.declNode, name));

    for (let i = 0; i < stmts.length; i++) {
      const replaceInNode = (node: t.Node | null | undefined, activeDeclSkip: Set<string>): t.Node | null | undefined => {
        if (!node || typeof node !== 'object' || !('type' in node)) return node;

        const ownName = declNodeToName.get(node);
        const nextSkip = ownName ? new Set([...activeDeclSkip, ownName]) : activeDeclSkip;

        const keys = t.VISITOR_KEYS[node.type];
        if (keys) {
          const rec = node as unknown as Record<string, unknown>;
          for (const k of keys) {
            const child = rec[k];
            if (Array.isArray(child)) {
              let arrChanged = false;
              const nextArr = child.map((item) => {
                if (item && typeof item === 'object' && 'type' in item) {
                  const res = replaceInNode(item as t.Node, nextSkip);
                  if (res !== item) arrChanged = true;
                  return res;
                }
                return item;
              });
              if (arrChanged) rec[k] = nextArr;
            } else if (child && typeof child === 'object' && 'type' in child) {
              const res = replaceInNode(child as t.Node, nextSkip);
              if (res !== child) rec[k] = res;
            }
          }
        }

        // Exit replacement: Call to proxy function `E['hWfpW'](x, y)` or `E.hWfpW(x, y)`
        if (t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.object)) {
          const objName = node.callee.object.name;
          if (!nextSkip.has(objName)) {
            const proxy = proxies.get(objName);
            if (proxy) {
              const propName =
                node.callee.computed && t.isStringLiteral(node.callee.property)
                  ? node.callee.property.value
                  : node.callee.computed && t.isNumericLiteral(node.callee.property)
                    ? String(node.callee.property.value)
                    : !node.callee.computed && t.isIdentifier(node.callee.property)
                      ? node.callee.property.name
                      : null;
              if (propName) {
                const entry = proxy.map.get(propName);
                if (entry) {
                  const args = node.arguments;
                  if (entry.kind === 'binary') {
                    const left = args[entry.paramA];
                    const right = args[entry.paramB];
                    if (left && right && t.isExpression(left) && t.isExpression(right)) {
                      proxy.used++;
                      stats.inlinedProxies++;
                      changed = true;
                      return t.binaryExpression(entry.operator, t.cloneNode(left, true), t.cloneNode(right, true));
                    }
                  } else if (entry.kind === 'logical') {
                    const left = args[entry.paramA];
                    const right = args[entry.paramB];
                    if (left && right && t.isExpression(left) && t.isExpression(right)) {
                      proxy.used++;
                      stats.inlinedProxies++;
                      changed = true;
                      return t.logicalExpression(entry.operator, t.cloneNode(left, true), t.cloneNode(right, true));
                    }
                  } else if (entry.kind === 'call') {
                    const fnArg = args[entry.fnParam];
                    const callArgs = entry.argParams.map((pIdx) => args[pIdx]);
                    if (fnArg && t.isExpression(fnArg) && callArgs.every((a) => a && t.isExpression(a))) {
                      proxy.used++;
                      stats.inlinedProxies++;
                      changed = true;
                      return t.callExpression(
                        t.cloneNode(fnArg, true),
                        (callArgs as t.Expression[]).map((a) => t.cloneNode(a, true))
                      );
                    }
                  }
                }
              }
            }
          }
        }

        // Member lookup of proxy/constant-map literal: `v4.E`, `vk.E`, `E['cfUcQ']`
        if (t.isMemberExpression(node) && t.isIdentifier(node.object)) {
          const objName = node.object.name;
          if (!nextSkip.has(objName)) {
            const proxy = proxies.get(objName);
            if (proxy) {
              const propName =
                node.computed && t.isStringLiteral(node.property)
                  ? node.property.value
                  : node.computed && t.isNumericLiteral(node.property)
                    ? String(node.property.value)
                    : !node.computed && t.isIdentifier(node.property)
                      ? node.property.name
                      : null;
              if (propName) {
                const entry = proxy.map.get(propName);
                if (entry && entry.kind === 'literal') {
                  proxy.used++;
                  stats.inlinedProxies++;
                  changed = true;
                  return t.cloneNode(entry.node, true);
                }
              }
            }
          }
        }

        return node;
      };

      replaceInNode(stmts[i], new Set<string>());
    }

    // Prune dead proxy/constant-map declarators if they have no remaining references in the block
    const deadDeclarators = new Set<t.Node>();
    proxies.forEach((proxy, objName) => {
      if (proxy.used === 0) return;
      let stillReferenced = false;
      const checkRef = (n: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
        if (stillReferenced || !n || typeof n !== 'object' || !('type' in n)) return;
        if (n === proxy.declNode || deadDeclarators.has(n)) return;
        if (t.isIdentifier(n, { name: objName })) {
          const isNonRef =
            parent &&
            ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
              (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
              (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key'));
          if (!isNonRef) {
            stillReferenced = true;
            return;
          }
        }
        const keys = t.VISITOR_KEYS[n.type];
        if (!keys) return;
        const rec = n as unknown as Record<string, unknown>;
        for (const k of keys) {
          const c = rec[k];
          if (Array.isArray(c)) {
            for (const item of c) {
              if (item && typeof item === 'object' && 'type' in item) checkRef(item as t.Node, n, k);
            }
          } else if (c && typeof c === 'object' && 'type' in c) {
            checkRef(c as t.Node, n, k);
          }
        }
      };

      for (let i = 0; i < stmts.length; i++) {
        checkRef(stmts[i]);
        if (stillReferenced) break;
      }
      if (!stillReferenced) {
        deadDeclarators.add(proxy.declNode);
      }
    });

    if (deadDeclarators.size > 0) {
      for (let i = stmts.length - 1; i >= 0; i--) {
        const stmt = stmts[i];
        if (t.isVariableDeclaration(stmt)) {
          stmt.declarations = stmt.declarations.filter((d) => !deadDeclarators.has(d));
          if (stmt.declarations.length === 0) {
            stmts.splice(i, 1);
          }
        }
      }
    }
  };

  // Run on Program body and every BlockStatement
  processBlockStatements(ast.program.body);
  visitNode(ast, {
    enter(node) {
      if (t.isBlockStatement(node)) {
        processBlockStatements(node.body);
      }
    },
  });

  return changed;
}

/**
 * Pass 5: Control Flow Flattening Restoration (`var order = '2|0|1'.split('|'), idx = 0; while (true) { switch (order[idx++]) { ... } break; }`)
 */
function passUnflattenControlFlow(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  const processStatements = (stmts: t.Statement[]) => {
    for (let i = 0; i < stmts.length; i++) {
      const stmt = stmts[i];
      if (!t.isWhileStatement(stmt)) continue;

      const testVal = extractStaticValue(stmt.test);
      if (!testVal.ok || !testVal.value) continue;

      if (!t.isBlockStatement(stmt.body) || stmt.body.body.length === 0) continue;
      const firstInWhile = stmt.body.body[0];
      if (!t.isSwitchStatement(firstInWhile)) continue;

      // Switch discriminant: `orderArr[idx++]`
      const disc = firstInWhile.discriminant;
      if (
        !t.isMemberExpression(disc) ||
        !disc.computed ||
        !t.isIdentifier(disc.object) ||
        !t.isUpdateExpression(disc.property) ||
        !t.isIdentifier(disc.property.argument)
      ) {
        continue;
      }

      const arrVarName = disc.object.name;
      const idxVarName = disc.property.argument.name;

      // Find preceding declaration of `arrVarName = '2|0|1'.split('|')`
      let orderList: string[] | null = null;
      const declIndicesToClean: number[] = [];

      for (let j = Math.max(0, i - 4); j < i; j++) {
        const prev = stmts[j];
        if (!t.isVariableDeclaration(prev)) continue;
        for (const decl of prev.declarations) {
          if (t.isIdentifier(decl.id, { name: arrVarName }) && decl.init) {
            if (
              t.isCallExpression(decl.init) &&
              t.isMemberExpression(decl.init.callee) &&
              t.isStringLiteral(decl.init.callee.object) &&
              ((!decl.init.callee.computed && t.isIdentifier(decl.init.callee.property, { name: 'split' })) ||
                (decl.init.callee.computed && t.isStringLiteral(decl.init.callee.property, { value: 'split' }))) &&
              decl.init.arguments.length === 1 &&
              t.isStringLiteral(decl.init.arguments[0])
            ) {
              orderList = decl.init.callee.object.value.split(decl.init.arguments[0].value);
              if (prev.declarations.length === 1 || prev.declarations.every((d) => t.isIdentifier(d.id) && (d.id.name === arrVarName || d.id.name === idxVarName))) {
                declIndicesToClean.push(j);
              }
            }
          } else if (t.isIdentifier(decl.id, { name: idxVarName }) && prev.declarations.length === 1) {
            declIndicesToClean.push(j);
          }
        }
      }

      if (!orderList || orderList.length === 0) continue;

      const caseMap = new Map<string, t.Statement[]>();
      for (const cs of firstInWhile.cases) {
        if (!cs.test) continue;
        const caseKey = extractStaticValue(cs.test);
        if (!caseKey.ok) continue;
        const cleanBody = cs.consequent.filter((s) => !t.isContinueStatement(s));
        caseMap.set(String(caseKey.value), cleanBody);
      }

      if (!orderList.every((k) => caseMap.has(k))) continue;

      const unflattened: t.Statement[] = [];
      for (const k of orderList) {
        const block = caseMap.get(k)!;
        for (const s of block) {
          unflattened.push(t.cloneNode(s, true));
        }
      }

      // Replace the while statement with the ordered statements
      stmts.splice(i, 1, ...unflattened);

      // Remove the now-dead order/index declarations before `i`
      const uniqueClean = Array.from(new Set(declIndicesToClean)).sort((a, b) => b - a);
      for (const cleanIdx of uniqueClean) {
        stmts.splice(cleanIdx, 1);
      }

      stats.unflattenedFlows++;
      changed = true;
      return;
    }
  };

  processStatements(ast.program.body);
  visitNode(ast, {
    enter(node) {
      if (t.isBlockStatement(node)) {
        processStatements(node.body);
      }
    },
  });

  return changed;
}

/**
 * Pass 6: Dead Code & Constant Branch Elimination (`if (true)`, `if (false)`, `true ? a : b`)
 */
function passRemoveDeadCode(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  visitNode(ast, {
    exit(node) {
      if (t.isConditionalExpression(node)) {
        const test = extractStaticValue(node.test);
        if (test.ok) {
          stats.removedDeadBranches++;
          changed = true;
          return test.value ? node.consequent : node.alternate;
        }
      }

      if (t.isIfStatement(node)) {
        const test = extractStaticValue(node.test);
        if (test.ok) {
          stats.removedDeadBranches++;
          changed = true;
          if (test.value) {
            return node.consequent;
          }
          return node.alternate ?? null;
        }
      }

      if (t.isEmptyStatement(node)) {
        changed = true;
        return null;
      }

      // Flatten nested bare BlockStatements inside a BlockStatement
      if (t.isBlockStatement(node)) {
        const flattened: t.Statement[] = [];
        let modified = false;
        for (const s of node.body) {
          if (t.isBlockStatement(s) && !s.body.some((inner) => t.isVariableDeclaration(inner) && inner.kind !== 'var')) {
            flattened.push(...s.body);
            modified = true;
          } else {
            flattened.push(s);
          }
        }
        if (modified) {
          node.body = flattened;
          changed = true;
        }
      }
    },
  });

  return changed;
}

/**
 * Pass 7: Computed Member Property Simplification (`obj['foo']` -> `obj.foo`)
 */
function passBracketToDot(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  visitNode(ast, {
    enter(node) {
      if (
        t.isMemberExpression(node) &&
        node.computed &&
        t.isStringLiteral(node.property) &&
        isSafeDotProp(node.property.value)
      ) {
        (node as { computed: boolean }).computed = false;
        node.property = t.identifier(node.property.value);
        stats.bracketToDot++;
        changed = true;
      } else if (
        t.isObjectProperty(node) &&
        node.computed &&
        t.isStringLiteral(node.key) &&
        isSafeDotProp(node.key.value)
      ) {
        (node as { computed: boolean }).computed = false;
        node.key = t.identifier(node.key.value);
        stats.bracketToDot++;
        changed = true;
      }
    },
  });

  return changed;
}

/**
 * Pass 8: Split Sequence Expressions (`a(), b(), c();` -> separate lines)
 */
function passSplitSequences(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  const expandBody = (stmts: t.Statement[]) => {
    const next: t.Statement[] = [];
    let modified = false;
    for (const s of stmts) {
      if (t.isExpressionStatement(s) && t.isSequenceExpression(s.expression)) {
        for (const expr of s.expression.expressions) {
          next.push(t.expressionStatement(expr));
        }
        stats.splitSequences++;
        modified = true;
      } else if (t.isReturnStatement(s) && s.argument && t.isSequenceExpression(s.argument)) {
        const exprs = s.argument.expressions;
        for (let i = 0; i < exprs.length - 1; i++) {
          next.push(t.expressionStatement(exprs[i]));
        }
        next.push(t.returnStatement(exprs[exprs.length - 1]));
        stats.splitSequences++;
        modified = true;
      } else {
        next.push(s);
      }
    }
    if (modified) {
      stmts.splice(0, stmts.length, ...next);
      changed = true;
    }
  };

  expandBody(ast.program.body);
  visitNode(ast, {
    enter(node) {
      if (t.isBlockStatement(node)) {
        expandBody(node.body);
      } else if (t.isIfStatement(node)) {
        if (!t.isBlockStatement(node.consequent) && t.isExpressionStatement(node.consequent) && t.isSequenceExpression(node.consequent.expression)) {
          node.consequent = t.blockStatement(node.consequent.expression.expressions.map((e) => t.expressionStatement(e)));
          stats.splitSequences++;
          changed = true;
        }
      }
    },
  });

  return changed;
}

/**
 * Pass 9 (Optional): Rename obfuscated hex identifiers (`_0x4f2a1b` -> `v1`, `fn1`)
 */
function passRenameHexVars(ast: t.File, stats: DeobfuscateStats): boolean {
  const hexRegex = /^_0x[0-9a-fA-F]{3,}$/;
  const renameMap = new Map<string, string>();
  let fnSeq = 0;
  let varSeq = 0;
  let argSeq = 0;

  // First collect declared hex identifiers so we never rename external/property names
  visitNode(ast, {
    enter(node) {
      if (t.isFunctionDeclaration(node) && node.id && hexRegex.test(node.id.name)) {
        if (!renameMap.has(node.id.name)) renameMap.set(node.id.name, `fn_${++fnSeq}`);
      } else if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && hexRegex.test(node.id.name)) {
        if (!renameMap.has(node.id.name)) {
          const isFn = t.isFunctionExpression(node.init) || t.isArrowFunctionExpression(node.init);
          renameMap.set(node.id.name, isFn ? `fn_${++fnSeq}` : `v_${++varSeq}`);
        }
      }
      if (t.isFunction(node)) {
        for (const p of node.params) {
          if (t.isIdentifier(p) && hexRegex.test(p.name) && !renameMap.has(p.name)) {
            renameMap.set(p.name, `arg_${++argSeq}`);
          }
        }
      }
    },
  });

  if (renameMap.size === 0) return false;

  // Replace identifier references (skipping non-computed member property names & object property keys)
  visitNode(ast, {
    enter(node) {
      if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property)) {
        // Rename only object, not non-computed property name
        return;
      }
      if (t.isObjectProperty(node) && !node.computed && t.isIdentifier(node.key)) {
        return;
      }
    },
  });

  // Safe targeted identifier rename avoiding property keys
  const renameRecursive = (node: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
    if (!node || typeof node !== 'object' || !('type' in node)) return;
    if (t.isIdentifier(node)) {
      const isNonComputedProp =
        parent &&
        ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
          (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
          (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key') ||
          (t.isClassMethod(parent) && !parent.computed && parentKey === 'key'));
      if (!isNonComputedProp) {
        const mapped = renameMap.get(node.name);
        if (mapped) node.name = mapped;
      }
      return;
    }

    const keys = t.VISITOR_KEYS[node.type];
    if (!keys) return;
    const rec = node as unknown as Record<string, unknown>;
    for (const k of keys) {
      const child = rec[k];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && 'type' in item) {
            renameRecursive(item as t.Node, node, k);
          }
        }
      } else if (child && typeof child === 'object' && 'type' in child) {
        renameRecursive(child as t.Node, node, k);
      }
    }
  };

  renameRecursive(ast);
  stats.renamedVars += renameMap.size;
  return true;
}

/**
 * Scan deobfuscated code for crypto / signature / anti-debug hotspots
 */
export function scanCryptoHints(code: string): CryptoHint[] {
  const patterns: Array<{ regex: RegExp; category: CryptoHint['category'] }> = [
    {
      regex: /\b(CryptoJS|JSEncrypt|SubtleCrypto|WebAssembly|AES|DES|TripleDES|RSA|HMAC|HmacSHA256|HmacMD5|MD5|SHA256|SHA1|SHA512|PBKDF2|SM2|SM3|SM4|encrypt|decrypt)\b/i,
      category: 'crypto',
    },
    {
      regex: /\b(sign|signature|x-sign|nonce|timestamp|[a-z_$][a-zA-Z0-9_$]*Sign)\b/,
      category: 'sign',
    },
    {
      regex: /\b(Authorization|Bearer|csrf|xsrf|access_token|session_id)\b/i,
      category: 'auth',
    },
    {
      regex: /\b(debugger|eval|setInterval)\b/,
      category: 'anti-debug',
    },
  ];

  const hints: CryptoHint[] = [];
  const lines = code.split('\n');
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const p of patterns) {
      const m = line.match(p.regex);
      if (m) {
        const kw = m[1];
        const key = `${i + 1}:${kw.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          hints.push({
            keyword: kw,
            category: p.category,
            line: i + 1,
            snippet: line.trim().slice(0, 80),
          });
        }
        break;
      }
    }
    if (hints.length >= 40) break;
  }

  return hints;
}

/**
 * Collect free (non-local, non-builtin) identifier references inside an AST subtree.
 */
function collectFreeIdentifiers(root: t.Node): Set<string> {
  const localBindings = new Set<string>();
  const refs = new Set<string>();

  const collectPatternNames = (pat: t.Node | null | undefined, out: Set<string>) => {
    if (!pat) return;
    if (t.isIdentifier(pat)) out.add(pat.name);
    else if (t.isAssignmentPattern(pat)) collectPatternNames(pat.left, out);
    else if (t.isRestElement(pat)) collectPatternNames(pat.argument, out);
    else if (t.isArrayPattern(pat)) pat.elements.forEach((el) => collectPatternNames(el, out));
    else if (t.isObjectPattern(pat)) {
      pat.properties.forEach((p) => {
        if (t.isRestElement(p)) collectPatternNames(p.argument, out);
        else if (t.isObjectProperty(p)) collectPatternNames(p.value, out);
      });
    }
  };

  // Pass 1: collect inner function params / local declarations (excluding top-level decl id itself)
  const walkBindings = (node: t.Node | null | undefined, isRoot: boolean) => {
    if (!node || typeof node !== 'object' || !('type' in node)) return;
    if (t.isFunction(node)) {
      node.params.forEach((p) => collectPatternNames(p, localBindings));
      if (!isRoot && t.isFunctionDeclaration(node) && node.id) localBindings.add(node.id.name);
      if (t.isFunctionExpression(node) && node.id) localBindings.add(node.id.name);
    }
    if (!isRoot && t.isVariableDeclarator(node)) {
      collectPatternNames(node.id, localBindings);
    }
    if (t.isCatchClause(node) && node.param) {
      collectPatternNames(node.param, localBindings);
    }

    const keys = t.VISITOR_KEYS[node.type];
    if (!keys) return;
    const rec = node as unknown as Record<string, unknown>;
    for (const k of keys) {
      const child = rec[k];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && 'type' in item) walkBindings(item as t.Node, false);
        }
      } else if (child && typeof child === 'object' && 'type' in child) {
        walkBindings(child as t.Node, false);
      }
    }
  };
  walkBindings(root, true);

  // Pass 2: collect referenced identifiers excluding property keys & local bindings
  const walkRefs = (node: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
    if (!node || typeof node !== 'object' || !('type' in node)) return;
    if (t.isIdentifier(node)) {
      const isNonComputedProp =
        parent &&
        ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
          (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
          (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key') ||
          (t.isClassMethod(parent) && !parent.computed && parentKey === 'key') ||
          (t.isLabeledStatement(parent) && parentKey === 'label') ||
          (t.isBreakStatement(parent) && parentKey === 'label') ||
          (t.isContinueStatement(parent) && parentKey === 'label'));
      const isOwnDeclName =
        parent &&
        ((t.isFunctionDeclaration(parent) && parentKey === 'id') ||
          (t.isVariableDeclarator(parent) && parentKey === 'id'));
      if (!isNonComputedProp && !isOwnDeclName && !localBindings.has(node.name) && !JS_BUILTIN_GLOBALS.has(node.name)) {
        refs.add(node.name);
      }
      return;
    }

    const keys = t.VISITOR_KEYS[node.type];
    if (!keys) return;
    const rec = node as unknown as Record<string, unknown>;
    for (const k of keys) {
      const child = rec[k];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && 'type' in item) walkRefs(item as t.Node, node, k);
        }
      } else if (child && typeof child === 'object' && 'type' in child) {
        walkRefs(child as t.Node, node, k);
      }
    }
  };
  walkRefs(root);

  return refs;
}

/**
 * Like collectFreeIdentifiers, but also distinguishes `obj.prop` / `obj['prop']` property-only reads
 * from whole-identifier uses so giant helper objects like `var aXI = { d: decoder, P: businessFn }`
 * can be sliced to ONLY `{ d: decoder }`.
 */
function collectFreeUsage(root: t.Node): { wholeRefs: Set<string>; propRefs: Map<string, Set<string>> } {
  const freeAll = collectFreeIdentifiers(root);
  const wholeRefs = new Set<string>();
  const propRefs = new Map<string, Set<string>>();

  const walk = (node: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
    if (!node || typeof node !== 'object' || !('type' in node)) return;

    if (t.isIdentifier(node)) {
      const isNonComputedProp =
        parent &&
        ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
          (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
          (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key') ||
          (t.isClassMethod(parent) && !parent.computed && parentKey === 'key'));
      const isOwnDeclName =
        parent &&
        ((t.isFunctionDeclaration(parent) && parentKey === 'id') ||
          (t.isVariableDeclarator(parent) && parentKey === 'id'));
      if (!isNonComputedProp && !isOwnDeclName && freeAll.has(node.name)) {
        if (parent && t.isMemberExpression(parent) && parentKey === 'object') {
          const propKey =
            !parent.computed && t.isIdentifier(parent.property)
              ? parent.property.name
              : parent.computed && t.isStringLiteral(parent.property)
                ? parent.property.value
                : null;
          if (propKey !== null) {
            const set = propRefs.get(node.name) ?? new Set<string>();
            set.add(propKey);
            propRefs.set(node.name, set);
            return;
          }
        }
        wholeRefs.add(node.name);
      }
      return;
    }

    const keys = t.VISITOR_KEYS[node.type];
    if (!keys) return;
    const rec = node as unknown as Record<string, unknown>;
    for (const k of keys) {
      const child = rec[k];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && 'type' in item) walk(item as t.Node, node, k);
        }
      } else if (child && typeof child === 'object' && 'type' in child) {
        walk(child as t.Node, node, k);
      }
    }
  };
  walk(root);

  return { wholeRefs, propRefs };
}

function getObjectPropStaticKey(prop: t.ObjectMethod | t.ObjectProperty | t.SpreadElement): string | null {
  if (t.isObjectProperty(prop) || t.isObjectMethod(prop)) {
    if (!prop.computed && t.isIdentifier(prop.key)) return prop.key.name;
    if (t.isStringLiteral(prop.key)) return prop.key.value;
    if (t.isNumericLiteral(prop.key)) return String(prop.key.value);
  }
  return null;
}

/**
 * Pass: Safe Local Constant Propagation & Opaque Predicate Folding
 * Propagates single-assignment static primitives (e.g. `var acz = 732; ... yy(acz)`)
 * and folds unmutated object/array `typeof` & boolean opaque predicates (`var acz = "e"; acz = true; ... !!acz ? A : B`).
 */
function passPropagateLocalConstants(ast: t.File, stats: DeobfuscateStats): boolean {
  let changed = false;

  const collectLocalShadowedNames = (fnNode: t.Function): Set<string> => {
    const names = new Set<string>();
    const grabPat = (pat: t.Node | null | undefined) => {
      if (!pat) return;
      if (t.isIdentifier(pat)) names.add(pat.name);
      else if (t.isAssignmentPattern(pat)) grabPat(pat.left);
      else if (t.isRestElement(pat)) grabPat(pat.argument);
      else if (t.isArrayPattern(pat)) pat.elements.forEach((e) => grabPat(e));
      else if (t.isObjectPattern(pat)) {
        pat.properties.forEach((p) => {
          if (t.isRestElement(p)) grabPat(p.argument);
          else if (t.isObjectProperty(p)) grabPat(p.value);
        });
      }
    };
    fnNode.params.forEach((p) => grabPat(p));
    if (t.isFunctionDeclaration(fnNode) && fnNode.id) names.add(fnNode.id.name);
    if (t.isFunctionExpression(fnNode) && fnNode.id) names.add(fnNode.id.name);

    const walkLocal = (n: t.Node | null | undefined, isRoot: boolean) => {
      if (!n || typeof n !== 'object' || !('type' in n)) return;
      if (!isRoot && t.isFunction(n)) return; // deeper function has its own scope
      if (t.isVariableDeclarator(n)) grabPat(n.id);
      if (t.isFunctionDeclaration(n) && n.id) names.add(n.id.name);
      if (t.isCatchClause(n) && n.param) grabPat(n.param);
      const keys = t.VISITOR_KEYS[n.type];
      if (!keys) return;
      const rec = n as unknown as Record<string, unknown>;
      for (const k of keys) {
        const c = rec[k];
        if (Array.isArray(c)) c.forEach((x) => walkLocal(x as t.Node, false));
        else walkLocal(c as t.Node, false);
      }
    };
    walkLocal(fnNode.body, true);
    return names;
  };

  const processBody = (stmts: t.Statement[]) => {
    if (stmts.length < 2) return;

    interface ConstWrite {
      stmtIdx: number;
      topLevelSimple: boolean;
      valueKind: 'primitive' | 'object' | 'unknown';
      value?: unknown;
    }

    interface ConstCandidate {
      name: string;
      declStmtIdx: number;
      initKind: 'primitive' | 'object' | 'other';
      initValue?: unknown;
      writes: ConstWrite[];
      earliestReadStmtIdx: number;
    }

    const candidates = new Map<string, ConstCandidate>();
    const duplicatedNames = new Set<string>();

    // Step 1: Gather var/let/const declarations directly in `stmts`
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      if (t.isVariableDeclaration(s)) {
        for (const d of s.declarations) {
          if (!t.isIdentifier(d.id)) continue;
          const name = d.id.name;
          if (candidates.has(name)) {
            duplicatedNames.add(name);
            continue;
          }
          const ext = extractStaticValue(d.init);
          if (ext.ok && (typeof ext.value === 'number' || typeof ext.value === 'string' || typeof ext.value === 'boolean' || ext.value === null)) {
            candidates.set(name, {
              name,
              declStmtIdx: i,
              initKind: 'primitive',
              initValue: ext.value,
              writes: [],
              earliestReadStmtIdx: Infinity,
            });
          } else if (t.isObjectExpression(d.init) || t.isArrayExpression(d.init)) {
            candidates.set(name, {
              name,
              declStmtIdx: i,
              initKind: 'object',
              writes: [],
              earliestReadStmtIdx: Infinity,
            });
          } else {
            candidates.set(name, {
              name,
              declStmtIdx: i,
              initKind: 'other',
              writes: [],
              earliestReadStmtIdx: Infinity,
            });
          }
        }
      }
    }

    for (const dup of duplicatedNames) candidates.delete(dup);
    if (candidates.size === 0) return;

    // Step 2: Scan writes & earliest reads across `stmts` respecting nested function shadowing
    for (let i = 0; i < stmts.length; i++) {
      const stmt = stmts[i];
      const topSimpleAssign =
        t.isExpressionStatement(stmt) &&
        t.isAssignmentExpression(stmt.expression) &&
        stmt.expression.operator === '=' &&
        t.isIdentifier(stmt.expression.left)
          ? stmt.expression
          : null;

      const scan = (node: t.Node | null | undefined, shadowed: Set<string>, parent?: t.Node, parentKey?: string) => {
        if (!node || typeof node !== 'object' || !('type' in node)) return;

        if (t.isFunction(node)) {
          const innerShadow = new Set(shadowed);
          collectLocalShadowedNames(node).forEach((n) => innerShadow.add(n));
          scan(node.body, innerShadow, node, 'body');
          return;
        }

        if (t.isAssignmentExpression(node) && t.isIdentifier(node.left)) {
          const name = node.left.name;
          if (!shadowed.has(name) && candidates.has(name)) {
            const c = candidates.get(name)!;
            if (node === topSimpleAssign) {
              const ext = extractStaticValue(node.right);
              const isPrim = ext.ok && (typeof ext.value === 'number' || typeof ext.value === 'string' || typeof ext.value === 'boolean' || ext.value === null);
              const isObj = t.isObjectExpression(node.right) || t.isArrayExpression(node.right);
              c.writes.push({
                stmtIdx: i,
                topLevelSimple: true,
                valueKind: isPrim ? 'primitive' : isObj ? 'object' : 'unknown',
                value: isPrim ? ext.value : undefined,
              });
            } else {
              c.writes.push({ stmtIdx: i, topLevelSimple: false, valueKind: 'unknown' });
            }
          }
          scan(node.right, shadowed, node, 'right');
          return;
        }

        if (t.isUpdateExpression(node) && t.isIdentifier(node.argument)) {
          const name = node.argument.name;
          if (!shadowed.has(name) && candidates.has(name)) {
            candidates.get(name)!.writes.push({ stmtIdx: i, topLevelSimple: false, valueKind: 'unknown' });
          }
          return;
        }

        if ((t.isForInStatement(node) || t.isForOfStatement(node)) && t.isIdentifier(node.left)) {
          const name = node.left.name;
          if (!shadowed.has(name) && candidates.has(name)) {
            candidates.get(name)!.writes.push({ stmtIdx: i, topLevelSimple: false, valueKind: 'unknown' });
          }
        }

        if (t.isIdentifier(node)) {
          const isNonRef =
            parent &&
            ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
              (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
              (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key') ||
              (t.isVariableDeclarator(parent) && parentKey === 'id') ||
              (t.isFunctionDeclaration(parent) && parentKey === 'id'));
          if (!isNonRef && !shadowed.has(node.name) && candidates.has(node.name)) {
            const c = candidates.get(node.name)!;
            if (i < c.earliestReadStmtIdx) c.earliestReadStmtIdx = i;
          }
          return;
        }

        const keys = t.VISITOR_KEYS[node.type];
        if (!keys) return;
        const rec = node as unknown as Record<string, unknown>;
        for (const k of keys) {
          const child = rec[k];
          if (Array.isArray(child)) {
            for (const item of child) {
              if (item && typeof item === 'object' && 'type' in item) scan(item as t.Node, shadowed, node, k);
            }
          } else if (child && typeof child === 'object' && 'type' in child) {
            scan(child as t.Node, shadowed, node, k);
          }
        }
      };

      scan(stmt, new Set<string>());
    }

    // Step 3: Classify immutable constants AND flow-sensitive top-level switches
    // (e.g. JSConfuser `var acz = "e"; acz = true; var aBs = !!acz ? realFn : fakeFn; ... acz = 42;`)
    const flowEligible = new Map<string, ConstCandidate>();
    candidates.forEach((c) => {
      if (c.writes.every((w) => w.topLevelSimple)) {
        const hasAnyStatic =
          c.initKind === 'primitive' ||
          c.initKind === 'object' ||
          c.writes.some((w) => w.valueKind === 'primitive' || w.valueKind === 'object');
        if (hasAnyStatic) {
          flowEligible.set(c.name, c);
        }
      }
    });

    if (flowEligible.size === 0) return;

    const getKnownStateAt = (
      name: string,
      stmtIdx: number,
      insideFunction: boolean
    ): { kind: 'primitive'; value: unknown } | { kind: 'object' } | null => {
      const c = flowEligible.get(name);
      if (!c) return null;

      // Determine latest state strictly before `stmtIdx`
      let kind: 'primitive' | 'object' | 'unknown' = 'unknown';
      let value: unknown = undefined;
      let lastWriteIdx = -1;

      if (c.declStmtIdx < stmtIdx) {
        kind = c.initKind === 'other' ? 'unknown' : c.initKind;
        value = c.initValue;
        lastWriteIdx = c.declStmtIdx;
      }

      let hasFutureWrite = false;
      for (const w of c.writes) {
        if (w.stmtIdx < stmtIdx) {
          kind = w.valueKind;
          value = w.value;
          lastWriteIdx = w.stmtIdx;
        } else {
          hasFutureWrite = true;
        }
      }

      if (kind === 'unknown' || lastWriteIdx < 0) return null;
      if (kind === 'primitive' && typeof value === 'string' && value.length > 48) return null;

      // Inside deferred function bodies, only propagate if variable will NEVER be mutated afterwards
      // AND wasn't read before its final static write
      if (insideFunction) {
        if (hasFutureWrite) return null;
        if (c.writes.length > 0 && c.earliestReadStmtIdx <= lastWriteIdx) return null;
      }

      return kind === 'primitive' ? { kind: 'primitive', value } : { kind: 'object' };
    };

    // Step 4: Replace read positions safely respecting inner shadowing & sync vs deferred execution
    for (let i = 0; i < stmts.length; i++) {
      const replaceInNode = (
        node: t.Node | null | undefined,
        shadowed: Set<string>,
        insideFunction: boolean,
        parent?: t.Node,
        parentKey?: string
      ): t.Node | null | undefined => {
        if (!node || typeof node !== 'object' || !('type' in node)) return node;

        if (t.isFunction(node)) {
          const innerShadow = new Set(shadowed);
          collectLocalShadowedNames(node).forEach((n) => innerShadow.add(n));
          replaceInNode(node.body, innerShadow, true, node, 'body');
          return node;
        }

        // Fold `typeof x` and `!x` for known object/array bindings (e.g. `"boolean" == typeof apX`)
        if (t.isUnaryExpression(node) && t.isIdentifier(node.argument) && !shadowed.has(node.argument.name)) {
          const st = getKnownStateAt(node.argument.name, i, insideFunction);
          if (st?.kind === 'object') {
            if (node.operator === 'typeof') {
              stats.foldedConstants++;
              changed = true;
              return t.stringLiteral('object');
            }
            if (node.operator === '!') {
              stats.foldedConstants++;
              changed = true;
              return t.booleanLiteral(false);
            }
          }
        }

        if (t.isIdentifier(node) && !shadowed.has(node.name)) {
          const isNonRef =
            parent &&
            ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
              (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
              (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key') ||
              (t.isVariableDeclarator(parent) && parentKey === 'id') ||
              (t.isFunctionDeclaration(parent) && parentKey === 'id') ||
              (t.isAssignmentExpression(parent) && parentKey === 'left') ||
              (t.isUpdateExpression(parent) && parentKey === 'argument') ||
              (t.isLabeledStatement(parent) && parentKey === 'label') ||
              (t.isBreakStatement(parent) && parentKey === 'label') ||
              (t.isContinueStatement(parent) && parentKey === 'label'));
          if (!isNonRef) {
            const st = getKnownStateAt(node.name, i, insideFunction);
            if (st?.kind === 'primitive') {
              const lit = makeLiteralNode(st.value);
              if (lit) {
                stats.foldedConstants++;
                changed = true;
                return lit;
              }
            }
          }
          return node;
        }

        const keys = t.VISITOR_KEYS[node.type];
        if (!keys) return node;
        const rec = node as unknown as Record<string, unknown>;
        for (const k of keys) {
          const child = rec[k];
          if (Array.isArray(child)) {
            let arrChanged = false;
            const nextArr = child.map((item) => {
              if (item && typeof item === 'object' && 'type' in item) {
                const res = replaceInNode(item as t.Node, shadowed, insideFunction, node, k);
                if (res !== item) arrChanged = true;
                return res;
              }
              return item;
            });
            if (arrChanged) rec[k] = nextArr;
          } else if (child && typeof child === 'object' && 'type' in child) {
            const res = replaceInNode(child as t.Node, shadowed, insideFunction, node, k);
            if (res !== child) rec[k] = res;
          }
        }
        return node;
      };

      replaceInNode(stmts[i], new Set<string>(), false);
    }
  };

  processBody(ast.program.body);
  visitNode(ast, {
    enter(node) {
      if (t.isBlockStatement(node)) {
        processBody(node.body);
      }
    },
  });

  return changed;
}

interface ScopeFrame {
  body: t.Statement[];
  enclosingStmt: t.Statement | null;
  iifeParamBindings?: Map<string, t.Expression>;
  enclosingFn?: { name: string; rawSource: string };
}

interface SliceItem {
  scopeDepth: number;
  stmtIdx: number;
  isExprStmt: boolean;
  code: string;
  node: t.Node;
  defines?: string;
}

function parseTargetDecoderNames(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/[\s,，;；]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && VALID_JS_IDENT.test(s) && !JS_RESERVED.has(s));
  return Array.from(new Set(parts)).slice(0, 12);
}

/**
 * Targeted Decoder Pass:
 * Given user-specified decoder function name(s) like `apw`, locates the definition anywhere in the AST,
 * computes its exact transitive dependency slice (arrays, encrypted strings, helpers, rotation IIFEs,
 * split assignments, outer scope closures), evaluates it in a loop-guarded isolated sandbox,
 * and replaces all static calls + aliases/wrappers!
 */
function passRestoreTargetedDecoders(
  ast: t.File,
  inputCode: string,
  targetNames: string[],
  stats: DeobfuscateStats,
  feedbackMap: Map<string, DecoderFeedback>
): boolean {
  if (targetNames.length === 0) return false;
  let anyChanged = false;

  // Helper: find every scope chain where `targetName` is defined
  const findTargetScopes = (targetName: string): ScopeFrame[][] => {
    const matches: ScopeFrame[][] = [];

    const scopeDefinesName = (body: t.Statement[], iifeParams?: Map<string, t.Expression>): boolean => {
      if (iifeParams?.has(targetName)) return true;
      for (const stmt of body) {
        if (t.isFunctionDeclaration(stmt) && stmt.id?.name === targetName) return true;
        if (t.isVariableDeclaration(stmt)) {
          for (const d of stmt.declarations) {
            if (t.isIdentifier(d.id, { name: targetName })) return true;
          }
        }
        if (t.isExpressionStatement(stmt)) {
          const exprs = t.isSequenceExpression(stmt.expression) ? stmt.expression.expressions : [stmt.expression];
          for (const e of exprs) {
            if (t.isAssignmentExpression(e) && t.isIdentifier(e.left, { name: targetName })) return true;
          }
        }
      }
      return false;
    };

    const walk = (node: t.Node | null | undefined, stack: ScopeFrame[], currentStmt: t.Statement | null) => {
      if (!node || typeof node !== 'object' || !('type' in node)) return;

      // Detect IIFE argument -> parameter binding: (function xXRQBR(apw){...})(realFn)
      if (
        t.isCallExpression(node) &&
        (t.isFunctionExpression(node.callee) || t.isArrowFunctionExpression(node.callee)) &&
        t.isBlockStatement(node.callee.body)
      ) {
        const paramBindings = new Map<string, t.Expression>();
        node.callee.params.forEach((p, idx) => {
          const arg = node.arguments[idx];
          if (t.isIdentifier(p) && arg && t.isExpression(arg)) {
            paramBindings.set(p.name, arg);
          }
        });
        const enclosingFn =
          t.isFunctionExpression(node.callee) &&
          node.callee.id &&
          typeof node.callee.start === 'number' &&
          typeof node.callee.end === 'number'
            ? { name: node.callee.id.name, rawSource: inputCode.slice(node.callee.start, node.callee.end) }
            : undefined;
        const innerFrame: ScopeFrame = {
          body: node.callee.body.body,
          enclosingStmt: null,
          iifeParamBindings: paramBindings,
          enclosingFn,
        };
        const parentStack = stack.map((f, idx) =>
          idx === stack.length - 1 ? { ...f, enclosingStmt: currentStmt } : f
        );
        const nextStack = [...parentStack, innerFrame];
        if (scopeDefinesName(innerFrame.body, paramBindings)) {
          matches.push(nextStack);
        }
        for (const s of innerFrame.body) {
          walk(s, nextStack, s);
        }
        return;
      }

      // Named FunctionDeclaration or FunctionExpression (preserve raw source for `.toString()` anti-tamper checks!)
      if (
        (t.isFunctionDeclaration(node) || t.isFunctionExpression(node)) &&
        node.id &&
        t.isBlockStatement(node.body)
      ) {
        const enclosingFn =
          typeof node.start === 'number' && typeof node.end === 'number'
            ? { name: node.id.name, rawSource: inputCode.slice(node.start, node.end) }
            : undefined;
        const innerFrame: ScopeFrame = {
          body: node.body.body,
          enclosingStmt: null,
          enclosingFn,
        };
        const parentStack = stack.map((f, idx) =>
          idx === stack.length - 1 ? { ...f, enclosingStmt: currentStmt } : f
        );
        const nextStack = [...parentStack, innerFrame];
        if (scopeDefinesName(innerFrame.body)) {
          matches.push(nextStack);
        }
        for (const s of innerFrame.body) {
          walk(s, nextStack, s);
        }
        return;
      }

      if (t.isBlockStatement(node)) {
        const innerFrame: ScopeFrame = { body: node.body, enclosingStmt: null };
        const parentStack = stack.map((f, idx) =>
          idx === stack.length - 1 ? { ...f, enclosingStmt: currentStmt } : f
        );
        const nextStack = [...parentStack, innerFrame];
        if (scopeDefinesName(innerFrame.body)) {
          matches.push(nextStack);
        }
        for (const s of innerFrame.body) {
          walk(s, nextStack, s);
        }
        return;
      }

      const keys = t.VISITOR_KEYS[node.type];
      if (!keys) return;
      const rec = node as unknown as Record<string, unknown>;
      for (const k of keys) {
        const child = rec[k];
        if (Array.isArray(child)) {
          for (const item of child) {
            if (item && typeof item === 'object' && 'type' in item) walk(item as t.Node, stack, currentStmt);
          }
        } else if (child && typeof child === 'object' && 'type' in child) {
          walk(child as t.Node, stack, currentStmt);
        }
      }
    };

    const rootFrame: ScopeFrame = { body: ast.program.body, enclosingStmt: null };
    if (scopeDefinesName(rootFrame.body)) {
      matches.push([rootFrame]);
    }
    for (const s of rootFrame.body) {
      walk(s, [rootFrame], s);
    }

    return matches;
  };

  for (const targetName of targetNames) {
    const scopeChains = findTargetScopes(targetName);
    if (scopeChains.length === 0) {
      if (!feedbackMap.has(targetName)) {
        feedbackMap.set(targetName, {
          name: targetName,
          status: 'not-found',
          replaced: 0,
          detail: '未在源码中找到该函数定义（请确认已贴入完整定义或外层壳）',
        });
      }
      continue;
    }

    let totalReplacedForTarget = 0;
    let lastError = '';

    for (const chain of scopeChains) {
      const targetScopeBody = chain[chain.length - 1].body;

      // Build per-scope symbol tables & mutators along the enclosing chain (excluding statements enclosing inner scopes!)
      const declsByScope: Array<Map<string, SliceItem[]>> = [];
      const mutatorsByScope: Array<Array<{ stmtIdx: number; stmt: t.Statement; code: string; refs: Set<string>; assigns: Set<string>; isIife: boolean }>> = [];

      for (let depth = 0; depth < chain.length; depth++) {
        const frame = chain[depth];
        const declMap = new Map<string, SliceItem[]>();
        const mutList: Array<{ stmtIdx: number; stmt: t.Statement; code: string; refs: Set<string>; assigns: Set<string>; isIife: boolean }> = [];

        const pushDecl = (name: string, item: SliceItem) => {
          const list = declMap.get(name) ?? [];
          list.push(item);
          declMap.set(name, list);
        };

        if (frame.iifeParamBindings) {
          frame.iifeParamBindings.forEach((argExpr, paramName) => {
            pushDecl(paramName, {
              scopeDepth: depth,
              stmtIdx: -1,
              isExprStmt: false,
              code: `var ${paramName} = ${generate(argExpr).code};`,
              node: argExpr,
              defines: paramName,
            });
          });
        }

        for (let i = 0; i < frame.body.length; i++) {
          const stmt = frame.body[i];
          if (frame.enclosingStmt && stmt === frame.enclosingStmt) continue;

          if (t.isFunctionDeclaration(stmt) && stmt.id) {
            pushDecl(stmt.id.name, {
              scopeDepth: depth,
              stmtIdx: i,
              isExprStmt: false,
              code: generate(stmt).code,
              node: stmt,
              defines: stmt.id.name,
            });
          } else if (t.isVariableDeclaration(stmt)) {
            const isMulti = stmt.declarations.length > 1;
            for (const d of stmt.declarations) {
              if (t.isIdentifier(d.id)) {
                pushDecl(d.id.name, {
                  scopeDepth: depth,
                  stmtIdx: i,
                  isExprStmt: false,
                  code: isMulti ? `${stmt.kind} ${generate(d).code};` : generate(stmt).code,
                  node: isMulti ? d : stmt,
                  defines: d.id.name,
                });
              }
            }
          } else if (t.isExpressionStatement(stmt)) {
            const exprs = t.isSequenceExpression(stmt.expression) ? stmt.expression.expressions : [stmt.expression];
            for (const e of exprs) {
              if (t.isAssignmentExpression(e) && t.isIdentifier(e.left)) {
                pushDecl(e.left.name, {
                  scopeDepth: depth,
                  stmtIdx: i,
                  isExprStmt: true,
                  code: `${generate(e).code};`,
                  node: e,
                  defines: e.left.name,
                });
              }
            }

            // Also track potential rotation / direct mutation statements (IIFEs, arr.push/reverse/splice, arr[i]=...)
            const rawCode = generate(stmt, { compact: true }).code;
            if (rawCode.length <= 120_000) {
              const unwrapped = t.isUnaryExpression(stmt.expression) ? stmt.expression.argument : stmt.expression;
              const isIife =
                t.isCallExpression(unwrapped) &&
                (t.isFunctionExpression(unwrapped.callee) || t.isArrowFunctionExpression(unwrapped.callee));
              const directTargets = new Set<string>();
              if (!isIife) {
                for (const e of exprs) {
                  if (t.isAssignmentExpression(e) && t.isMemberExpression(e.left) && t.isIdentifier(e.left.object)) {
                    directTargets.add(e.left.object.name);
                  } else if (
                    t.isCallExpression(e) &&
                    t.isMemberExpression(e.callee) &&
                    t.isIdentifier(e.callee.object) &&
                    !e.callee.computed &&
                    t.isIdentifier(e.callee.property) &&
                    ['push', 'shift', 'unshift', 'pop', 'splice', 'reverse', 'sort'].includes(e.callee.property.name)
                  ) {
                    directTargets.add(e.callee.object.name);
                  }
                }
              }

              const isRotationIife =
                isIife &&
                rawCode.length <= 20_000 &&
                ((rawCode.includes('push') && rawCode.includes('shift')) ||
                  rawCode.includes('splice') ||
                  rawCode.includes('reverse'));

              if (isRotationIife || directTargets.size > 0) {
                const refs = collectFreeIdentifiers(stmt);
                mutList.push({
                  stmtIdx: i,
                  stmt,
                  code: generate(stmt).code,
                  refs,
                  assigns: directTargets,
                  isIife,
                });
              }
            }
          }
        }

        declsByScope.push(declMap);
        mutatorsByScope.push(mutList);
      }

      // BFS backward dependency slice starting from `targetName`
      // Supports property-level slicing for object literals (e.g. `var bG = aXI.d` slices ONLY `aXI.d`, skipping `aXI.P`!)
      const includedNodes = new Set<t.Node>();
      const skipReplaceNodes = new Set<t.Node>();
      const sliceItems: SliceItem[] = [];
      const sliceItemByNode = new Map<t.Node, SliceItem>();
      const wholeNeeded = new Set<string>([targetName]);
      const propNeeded = new Map<string, Set<string>>();
      const resolvedState = new Map<string, 'whole' | Set<string>>();
      const queue: string[] = [targetName];
      let totalCodeBytes = 0;

      const enqueueUsageFromNode = (node: t.Node) => {
        const { wholeRefs, propRefs } = collectFreeUsage(node);
        wholeRefs.forEach((refName) => {
          const prevState = resolvedState.get(refName);
          wholeNeeded.add(refName);
          if (prevState !== 'whole') {
            queue.push(refName);
          }
        });
        propRefs.forEach((props, objName) => {
          const cur = propNeeded.get(objName) ?? new Set<string>();
          let addedProp = false;
          props.forEach((p) => {
            if (!cur.has(p)) {
              cur.add(p);
              addedProp = true;
            }
          });
          propNeeded.set(objName, cur);
          const prevState = resolvedState.get(objName);
          if (addedProp && prevState !== 'whole') {
            queue.push(objName);
          }
        });
      };

      const addItem = (item: SliceItem, originalNode: t.Node = item.node, skipNodesForReplace: t.Node[] = [originalNode]) => {
        const existing = sliceItemByNode.get(originalNode);
        if (existing) {
          // Upgrade pruned object literal item in-place if more properties or whole object became needed
          if (existing.code !== item.code) {
            totalCodeBytes += item.code.length - existing.code.length;
            existing.code = item.code;
            existing.node = item.node;
            skipNodesForReplace.forEach((n) => skipReplaceNodes.add(n));
            enqueueUsageFromNode(item.node);
          }
          return;
        }
        if (sliceItems.length >= 80 || totalCodeBytes + item.code.length > 450_000) return;
        includedNodes.add(originalNode);
        skipNodesForReplace.forEach((n) => skipReplaceNodes.add(n));
        sliceItems.push(item);
        sliceItemByNode.set(originalNode, item);
        totalCodeBytes += item.code.length;
        enqueueUsageFromNode(item.node);
      };

      const maybePruneObjectDecl = (item: SliceItem, sym: string): { sliced: SliceItem; skipNodes: t.Node[] } => {
        if (wholeNeeded.has(sym)) return { sliced: item, skipNodes: [item.node] };
        const neededProps = propNeeded.get(sym);
        if (!neededProps || neededProps.size === 0) return { sliced: item, skipNodes: [item.node] };

        let declarator: t.VariableDeclarator | null = null;
        let varKind: 'var' | 'let' | 'const' = 'var';
        if (t.isVariableDeclarator(item.node)) {
          declarator = item.node;
        } else if (t.isVariableDeclaration(item.node) && item.node.declarations.length === 1) {
          declarator = item.node.declarations[0];
          varKind = item.node.kind as 'var' | 'let' | 'const';
        }
        if (!declarator || !t.isIdentifier(declarator.id, { name: sym }) || !t.isObjectExpression(declarator.init)) {
          return { sliced: item, skipNodes: [item.node] };
        }

        const matchedProps = declarator.init.properties.filter((p) => {
          const k = getObjectPropStaticKey(p);
          return k !== null && neededProps.has(k);
        });
        if (matchedProps.length === 0 || matchedProps.length === declarator.init.properties.length) {
          return { sliced: item, skipNodes: [item.node] };
        }

        const prunedObj = t.objectExpression(matchedProps);
        const prunedDecl = t.variableDeclaration(varKind, [t.variableDeclarator(t.identifier(sym), prunedObj)]);
        return {
          sliced: {
            ...item,
            node: prunedDecl,
            code: generate(prunedDecl).code,
          },
          skipNodes: matchedProps,
        };
      };

      const lookupDecls = (name: string): SliceItem[] => {
        // Resolve from innermost scope outward
        for (let d = chain.length - 1; d >= 0; d--) {
          const found = declsByScope[d].get(name);
          if (found && found.length > 0) return found;
        }
        return [];
      };

      while (queue.length > 0 && sliceItems.length < 80) {
        const sym = queue.shift()!;
        const needsWhole = wholeNeeded.has(sym);
        const neededProps = propNeeded.get(sym);
        const prev = resolvedState.get(sym);

        if (prev === 'whole') continue;
        if (!needsWhole && prev && neededProps && Array.from(neededProps).every((p) => prev.has(p))) {
          continue;
        }

        resolvedState.set(sym, needsWhole ? 'whole' : new Set(neededProps ?? []));

        const items = lookupDecls(sym);
        for (const it of items) {
          const { sliced, skipNodes } = maybePruneObjectDecl(it, sym);
          addItem(sliced, it.node, skipNodes);
        }

        // Pull in any sibling rotation IIFE or direct mutator targeting `sym`
        for (let d = chain.length - 1; d >= 0; d--) {
          for (const m of mutatorsByScope[d]) {
            if (includedNodes.has(m.stmt)) continue;
            if (m.assigns.has(sym) || (m.isIife && m.refs.has(sym))) {
              addItem({ scopeDepth: d, stmtIdx: m.stmtIdx, isExprStmt: true, code: m.code, node: m.stmt });
            }
          }
        }
      }

      if (sliceItems.length === 0) continue;

      if (sliceItems.some((it) => hasDangerousSandboxNode(it.node))) {
        lastError = '依赖切片包含受限浏览器 API（如 fetch/document.cookie），已安全阻止执行';
        continue;
      }

      // Match exact JS execution semantics: FunctionDeclarations hoist first within a scope,
      // then all var/let/const initializers & expression statements (like rotation IIFEs) run in strict source order!
      sliceItems.sort((a, b) => {
        if (a.scopeDepth !== b.scopeDepth) return a.scopeDepth - b.scopeDepth;
        const aIsHoistedFn = t.isFunctionDeclaration(a.node) ? 0 : 1;
        const bIsHoistedFn = t.isFunctionDeclaration(b.node) ? 0 : 1;
        if (aIsHoistedFn !== bIsHoistedFn) return aIsHoistedFn - bIsHoistedFn;
        return a.stmtIdx - b.stmtIdx;
      });

      // Preserve original `.toString()` for named enclosing functions referenced by anti-tamper checks (e.g. `xXRQBR.toString()`)
      const definedInSlice = new Set<string>(
        sliceItems.map((it) => it.defines).filter((n): n is string => Boolean(n))
      );
      const enclosingFnStubs: string[] = [];
      for (const frame of chain) {
        if (
          frame.enclosingFn &&
          !definedInSlice.has(frame.enclosingFn.name) &&
          (wholeNeeded.has(frame.enclosingFn.name) || propNeeded.has(frame.enclosingFn.name))
        ) {
          enclosingFnStubs.push(
            `var ${frame.enclosingFn.name} = { toString: function () { return ${JSON.stringify(frame.enclosingFn.rawSource)}; } };`
          );
        }
      }

      const fullSliceCode = [...enclosingFnStubs, ...sliceItems.map((it) => it.code)].join('\n');
      const exportNames = Array.from(new Set([targetName, ...Array.from(definedInSlice)]));
      const sandboxRes = evalSetupInSandboxDetailed(fullSliceCode, exportNames);
      if (!sandboxRes.ok) {
        lastError = sandboxRes.error;
        continue;
      }

      // Collect any sandbox array variables (e.g. call-stack seed array `a`) for per-block `a.push(175)` tracking
      const stackArrayMap = new Map<string, unknown[]>();
      for (const name of exportNames) {
        if (name !== targetName && Array.isArray(sandboxRes.exports[name])) {
          stackArrayMap.set(name, sandboxRes.exports[name] as unknown[]);
        }
      }

      const exportedVal = sandboxRes.exports[targetName];
      const callableMap = new Map<string, (...args: unknown[]) => unknown>();
      const rawArrayVal = Array.isArray(exportedVal) ? (exportedVal as unknown[]) : null;

      if (typeof exportedVal === 'function') {
        callableMap.set(targetName, exportedVal as (...args: unknown[]) => unknown);
      } else if (!rawArrayVal) {
        lastError = `${targetName} 求值结果不是函数或数组（当前类型: ${typeof exportedVal}）`;
        continue;
      }

      // Discover aliases & pure wrapper functions of `targetName` inside the target scope
      const aliasOrWrapperNodes = new Set<t.Node>();
      const tryRegisterWrapper = (
        name: string,
        params: Array<t.Identifier | t.Pattern | t.RestElement>,
        innerCall: t.CallExpression,
        ownerNode: t.Node
      ): boolean => {
        if (callableMap.has(name)) return false;
        if (!params.every((p) => t.isIdentifier(p))) return false;
        if (!t.isIdentifier(innerCall.callee)) return false;
        const targetFn = callableMap.get(innerCall.callee.name);
        if (!targetFn) return false;
        const paramNames = (params as t.Identifier[]).map((p) => p.name);
        const argExprCodes = innerCall.arguments.map((a) => generate(a).code);
        if (!argExprCodes.every((c) => !DANGEROUS_SANDBOX_REGEX.test(c) && c.length < 120)) return false;
        try {
          const wrapperFactory = new Function(
            '__target__',
            `return function(${paramNames.join(', ')}) { return __target__(${argExprCodes.join(', ')}); };`
          );
          callableMap.set(name, wrapperFactory(targetFn) as (...args: unknown[]) => unknown);
          aliasOrWrapperNodes.add(ownerNode);
          return true;
        } catch {
          return false;
        }
      };

      if (callableMap.size > 0) {
        for (let layer = 0; layer < 6; layer++) {
          let foundNew = false;
          for (const stmt of targetScopeBody) {
            if (includedNodes.has(stmt)) continue;
            visitNode(stmt, {
              enter(node) {
                if (includedNodes.has(node)) return;
                if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && t.isIdentifier(node.init)) {
                  const targetFn = callableMap.get(node.init.name);
                  if (targetFn && !callableMap.has(node.id.name)) {
                    callableMap.set(node.id.name, targetFn);
                    aliasOrWrapperNodes.add(node);
                    foundNew = true;
                  }
                }
                if (
                  t.isVariableDeclarator(node) &&
                  t.isIdentifier(node.id) &&
                  (t.isFunctionExpression(node.init) || t.isArrowFunctionExpression(node.init))
                ) {
                  let innerCall: t.CallExpression | null = null;
                  if (t.isCallExpression(node.init.body)) {
                    innerCall = node.init.body;
                  } else if (
                    t.isBlockStatement(node.init.body) &&
                    node.init.body.body.length === 1 &&
                    t.isReturnStatement(node.init.body.body[0]) &&
                    t.isCallExpression(node.init.body.body[0].argument)
                  ) {
                    innerCall = node.init.body.body[0].argument;
                  }
                  if (innerCall && tryRegisterWrapper(node.id.name, node.init.params, innerCall, node)) {
                    foundNew = true;
                  }
                }
                if (
                  t.isFunctionDeclaration(node) &&
                  node.id &&
                  node.body.body.length === 1 &&
                  t.isReturnStatement(node.body.body[0]) &&
                  t.isCallExpression(node.body.body[0].argument)
                ) {
                  if (tryRegisterWrapper(node.id.name, node.params, node.body.body[0].argument, node)) {
                    foundNew = true;
                  }
                }
              },
            });
          }
          if (!foundNew) break;
        }
      }

      // Extract leading `<stackArr>.push(<staticVal>)` calls in a block (e.g. Aliyun WAF `try { a.push(175); ... } finally { a.pop(); }`)
      const collectLeadingStackPushes = (stmtsInBlock: t.Statement[]): Array<{ arr: unknown[]; val: unknown }> => {
        if (stackArrayMap.size === 0) return [];
        const pushes: Array<{ arr: unknown[]; val: unknown }> = [];
        const limit = Math.min(stmtsInBlock.length, 6);
        for (let idx = 0; idx < limit; idx++) {
          const st = stmtsInBlock[idx];
          if (!t.isExpressionStatement(st)) continue;
          const exprs = t.isSequenceExpression(st.expression) ? st.expression.expressions : [st.expression];
          for (const ex of exprs) {
            if (
              t.isCallExpression(ex) &&
              t.isMemberExpression(ex.callee) &&
              t.isIdentifier(ex.callee.object) &&
              ((!ex.callee.computed && t.isIdentifier(ex.callee.property, { name: 'push' })) ||
                (ex.callee.computed && t.isStringLiteral(ex.callee.property, { value: 'push' }))) &&
              ex.arguments.length === 1
            ) {
              const arr = stackArrayMap.get(ex.callee.object.name);
              const argVal = extractStaticValue(ex.arguments[0]);
              if (arr && argVal.ok) {
                pushes.push({ arr, val: argVal.value });
              }
            }
          }
        }
        return pushes;
      };

      // Apply any outer enclosing-scope stack seeds (e.g. when targetName itself is inside `try { a.push(175); ... }`)
      const outerPushes: Array<{ arr: unknown[]; val: unknown }> = [];
      for (const frame of chain) {
        for (const p of collectLeadingStackPushes(frame.body)) {
          p.arr.push(p.val);
          outerPushes.push(p);
        }
      }

      // Replace all static calls & direct lookups across targetScopeBody (tracking nested `try { a.push(SEED); }` blocks!)
      let scopeReplaced = 0;
      const replaceSubtree = (node: t.Node | null | undefined): t.Node | null | undefined => {
        if (!node || typeof node !== 'object' || !('type' in node)) return node;
        if (skipReplaceNodes.has(node) || aliasOrWrapperNodes.has(node)) return node;

        const blockPushes = t.isBlockStatement(node) ? collectLeadingStackPushes(node.body) : [];
        for (const p of blockPushes) p.arr.push(p.val);

        try {
          const keys = t.VISITOR_KEYS[node.type];
          if (keys) {
            const rec = node as unknown as Record<string, unknown>;
            for (const k of keys) {
              const child = rec[k];
              if (Array.isArray(child)) {
                let arrChanged = false;
                const nextArr = child.map((item) => {
                  if (item && typeof item === 'object' && 'type' in item) {
                    const res = replaceSubtree(item as t.Node);
                    if (res !== item) arrChanged = true;
                    return res;
                  }
                  return item;
                });
                if (arrChanged) rec[k] = nextArr;
              } else if (child && typeof child === 'object' && 'type' in child) {
                const res = replaceSubtree(child as t.Node);
                if (res !== child) rec[k] = res;
              }
            }
          }

          if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
            const fn = callableMap.get(node.callee.name);
            if (fn && node.arguments.length >= 1) {
              const staticArgs: unknown[] = [];
              let allStatic = true;
              for (const arg of node.arguments) {
                const ext = extractStaticValue(arg);
                if (!ext.ok) {
                  allStatic = false;
                  break;
                }
                staticArgs.push(ext.value);
              }
              if (allStatic) {
                try {
                  const decoded = fn(...staticArgs);
                  if (typeof decoded === 'string') {
                    scopeReplaced++;
                    stats.stringArrayCalls++;
                    return t.stringLiteral(decoded);
                  }
                } catch (err) {
                  if (!lastError) {
                    lastError = err instanceof Error ? err.message : String(err);
                  }
                }
              }
            }
          }

          if (
            rawArrayVal &&
            t.isMemberExpression(node) &&
            node.computed &&
            t.isIdentifier(node.object) &&
            node.object.name === targetName
          ) {
            const idxVal = extractStaticValue(node.property);
            if (idxVal.ok && typeof idxVal.value === 'number' && Number.isInteger(idxVal.value)) {
              const item = rawArrayVal[idxVal.value];
              if (typeof item === 'string') {
                scopeReplaced++;
                stats.stringArrayCalls++;
                return t.stringLiteral(item);
              }
            }
          }

          return node;
        } finally {
          for (let k = blockPushes.length - 1; k >= 0; k--) {
            blockPushes[k].arr.pop();
          }
        }
      };

      try {
        for (const stmt of targetScopeBody) {
          if (skipReplaceNodes.has(stmt)) continue;
          replaceSubtree(stmt);
        }
      } finally {
        for (let k = outerPushes.length - 1; k >= 0; k--) {
          outerPushes[k].arr.pop();
        }
      }

      if (scopeReplaced > 0) {
        totalReplacedForTarget += scopeReplaced;
        anyChanged = true;

        // Iteratively prune dead decoder shell (target + aliases + slice dependencies + pruned object properties + rotation IIFEs)
        const deadNodes = new Set<t.Node>();

        // Collect all candidate removable units from slice + aliases
        interface PrunableUnit {
          nodes: t.Node[];
          symbolName?: string;
          objectProp?: { objName: string; propName: string };
          isRotationIife?: boolean;
          iifeRefs?: Set<string>;
        }
        const prunableUnits: PrunableUnit[] = [];

        // 1. Aliases & wrappers
        aliasOrWrapperNodes.forEach((n) => {
          const sym =
            t.isVariableDeclarator(n) && t.isIdentifier(n.id)
              ? n.id.name
              : t.isFunctionDeclaration(n) && n.id
                ? n.id.name
                : undefined;
          prunableUnits.push({ nodes: [n], symbolName: sym });
        });

        // 2. Slice items (only those residing in targetScopeBody so we never accidentally break outer scopes shared elsewhere)
        const targetScopeDepth = chain.length - 1;
        sliceItemByNode.forEach((item, originalNode) => {
          if (item.scopeDepth !== targetScopeDepth) return;
          if (item.node !== originalNode && item.defines) {
            // Pruned object literal (e.g. `aXI.d` inside `var aXI = { d: ..., P: ... }`)
            const neededProps = propNeeded.get(item.defines);
            let decl: t.VariableDeclarator | null = null;
            if (t.isVariableDeclarator(originalNode)) decl = originalNode;
            else if (t.isVariableDeclaration(originalNode) && originalNode.declarations.length === 1) {
              decl = originalNode.declarations[0];
            }
            if (decl && t.isObjectExpression(decl.init) && neededProps) {
              for (const propNode of decl.init.properties) {
                const k = getObjectPropStaticKey(propNode);
                if (k !== null && neededProps.has(k)) {
                  prunableUnits.push({
                    nodes: [propNode],
                    objectProp: { objName: item.defines, propName: k },
                  });
                }
              }
            }
          } else if (item.defines) {
            prunableUnits.push({ nodes: [originalNode], symbolName: item.defines });
          } else if (t.isExpressionStatement(originalNode)) {
            prunableUnits.push({
              nodes: [originalNode],
              isRotationIife: true,
              iifeRefs: collectFreeIdentifiers(originalNode),
            });
          }
        });

        const isSymbolUsedOutside = (sym: string, extraSkip: Set<t.Node>): boolean => {
          let used = false;
          const walkCheck = (n: t.Node | null | undefined, parent?: t.Node, parentKey?: string) => {
            if (used || !n || typeof n !== 'object' || !('type' in n)) return;
            if (deadNodes.has(n) || extraSkip.has(n)) return;
            if (t.isIdentifier(n) && n.name === sym) {
              const isNonRef =
                parent &&
                ((t.isMemberExpression(parent) && !parent.computed && parentKey === 'property') ||
                  (t.isObjectProperty(parent) && !parent.computed && parentKey === 'key') ||
                  (t.isObjectMethod(parent) && !parent.computed && parentKey === 'key'));
              if (!isNonRef) {
                used = true;
              }
              return;
            }
            const keys = t.VISITOR_KEYS[n.type];
            if (!keys) return;
            const rec = n as unknown as Record<string, unknown>;
            for (const k of keys) {
              const child = rec[k];
              if (Array.isArray(child)) {
                for (const item of child) {
                  if (item && typeof item === 'object' && 'type' in item) walkCheck(item as t.Node, n, k);
                }
              } else if (child && typeof child === 'object' && 'type' in child) {
                walkCheck(child as t.Node, n, k);
              }
            }
          };
          for (const stmt of targetScopeBody) {
            walkCheck(stmt);
            if (used) break;
          }
          return used;
        };

        const isObjPropUsedOutside = (objName: string, propName: string, extraSkip: Set<t.Node>): boolean => {
          let used = false;
          const walkCheck = (n: t.Node | null | undefined) => {
            if (used || !n || typeof n !== 'object' || !('type' in n)) return;
            if (deadNodes.has(n) || extraSkip.has(n)) return;
            if (t.isMemberExpression(n) && t.isIdentifier(n.object, { name: objName })) {
              const k = !n.computed && t.isIdentifier(n.property)
                ? n.property.name
                : n.computed && t.isStringLiteral(n.property)
                  ? n.property.value
                  : null;
              if (k === propName) {
                used = true;
                return;
              }
            }
            const keys = t.VISITOR_KEYS[n.type];
            if (!keys) return;
            const rec = n as unknown as Record<string, unknown>;
            for (const k of keys) {
              const child = rec[k];
              if (Array.isArray(child)) {
                for (const item of child) {
                  if (item && typeof item === 'object' && 'type' in item) walkCheck(item as t.Node);
                }
              } else if (child && typeof child === 'object' && 'type' in child) {
                walkCheck(child as t.Node);
              }
            }
          };
          for (const stmt of targetScopeBody) {
            walkCheck(stmt);
            if (used) break;
          }
          return used;
        };

        // Group same-symbol units (e.g. `var apw;` + `apw = function(){...};`) so they can be checked & pruned together
        const unitsBySymbol = new Map<string, PrunableUnit[]>();
        for (const u of prunableUnits) {
          if (u.symbolName) {
            const arr = unitsBySymbol.get(u.symbolName) ?? [];
            arr.push(u);
            unitsBySymbol.set(u.symbolName, arr);
          }
        }

        // Collect all rotation IIFEs so a dead array isn't kept alive solely by its own rotation IIFE
        const rotationIifeNodes = new Set<t.Node>(
          prunableUnits.filter((u) => u.isRotationIife).flatMap((u) => u.nodes)
        );

        for (let pruneRound = 0; pruneRound < 6; pruneRound++) {
          let markedAny = false;

          // Prune unused named declarations/assignments
          unitsBySymbol.forEach((units, sym) => {
            const aliveNodes = units.flatMap((u) => u.nodes).filter((n) => !deadNodes.has(n));
            if (aliveNodes.length === 0) return;
            const skip = new Set<t.Node>([...aliveNodes, ...rotationIifeNodes]);
            if (!isSymbolUsedOutside(sym, skip)) {
              aliveNodes.forEach((n) => deadNodes.add(n));
              markedAny = true;
            }
          });

          // Prune unused sliced object properties (like `aXI.d`)
          for (const u of prunableUnits) {
            if (!u.objectProp) continue;
            const alive = u.nodes.filter((n) => !deadNodes.has(n));
            if (alive.length === 0) continue;
            const skip = new Set<t.Node>(alive);
            if (!isObjPropUsedOutside(u.objectProp.objName, u.objectProp.propName, skip)) {
              alive.forEach((n) => deadNodes.add(n));
              markedAny = true;
            }
          }

          // Prune rotation IIFEs once all their referenced slice symbols are dead
          const deadSymbols = new Set<string>();
          unitsBySymbol.forEach((units, sym) => {
            if (units.every((u) => u.nodes.every((n) => deadNodes.has(n)))) {
              deadSymbols.add(sym);
            }
          });
          for (const u of prunableUnits) {
            if (!u.isRotationIife || !u.iifeRefs) continue;
            if (u.nodes.every((n) => deadNodes.has(n))) continue;
            const refsSliceSym = Array.from(u.iifeRefs).filter((r) => unitsBySymbol.has(r));
            if (refsSliceSym.length > 0 && refsSliceSym.every((r) => deadSymbols.has(r))) {
              u.nodes.forEach((n) => deadNodes.add(n));
              markedAny = true;
            }
          }

          if (!markedAny) break;
        }

        if (deadNodes.size > 0) {
          for (let i = targetScopeBody.length - 1; i >= 0; i--) {
            const stmt = targetScopeBody[i];
            if (deadNodes.has(stmt)) {
              targetScopeBody.splice(i, 1);
              stats.removedDeadBranches++;
              continue;
            }
            // Handle ExpressionStatement whose inner AssignmentExpression or SequenceExpression element is dead
            if (t.isExpressionStatement(stmt) && deadNodes.has(stmt.expression)) {
              targetScopeBody.splice(i, 1);
              stats.removedDeadBranches++;
              continue;
            }
            visitNode(stmt, {
              exit(n) {
                if (deadNodes.has(n)) {
                  stats.removedDeadBranches++;
                  return null;
                }
                if (t.isVariableDeclaration(n) && n.declarations.length === 0) return null;
                if (t.isSequenceExpression(n) && n.expressions.length === 1) return n.expressions[0];
                if (t.isSequenceExpression(n) && n.expressions.length === 0) return null;
              },
            });
            if (
              (t.isVariableDeclaration(stmt) && stmt.declarations.length === 0) ||
              (t.isExpressionStatement(stmt) && !stmt.expression)
            ) {
              targetScopeBody.splice(i, 1);
            }
          }
        }
      }
    }

    const prev = feedbackMap.get(targetName);
    if (totalReplacedForTarget > 0) {
      feedbackMap.set(targetName, {
        name: targetName,
        status: 'ok',
        replaced: (prev?.status === 'ok' ? prev.replaced : 0) + totalReplacedForTarget,
      });
    } else if (!prev || prev.status !== 'ok') {
      if (lastError) {
        feedbackMap.set(targetName, {
          name: targetName,
          status: 'sandbox-error',
          replaced: 0,
          detail: lastError,
        });
      } else {
        feedbackMap.set(targetName, {
          name: targetName,
          status: 'no-calls',
          replaced: 0,
          detail: '函数已运行，但未匹配到返回字符串的静态参数调用',
        });
      }
    }
  }

  return anyChanged;
}

/**
 * Scan remaining AST for high-frequency static-argument calls (e.g. `apw(403)`, `apw(57)`)
 * so users can one-click pick likely obfuscated decoder functions.
 */
function scanDecoderCandidates(ast: t.File): DecoderCandidate[] {
  const definedNames = new Set<string>();
  const callCounts = new Map<string, number>();

  visitNode(ast, {
    enter(node) {
      if (t.isFunctionDeclaration(node) && node.id) {
        definedNames.add(node.id.name);
      } else if (t.isVariableDeclarator(node) && t.isIdentifier(node.id)) {
        definedNames.add(node.id.name);
      } else if (t.isAssignmentExpression(node) && t.isIdentifier(node.left)) {
        definedNames.add(node.left.name);
      }

      if (
        t.isCallExpression(node) &&
        t.isIdentifier(node.callee) &&
        node.arguments.length >= 1 &&
        node.arguments.length <= 4 &&
        !JS_BUILTIN_GLOBALS.has(node.callee.name)
      ) {
        const allStatic = node.arguments.every((a) => extractStaticValue(a).ok);
        if (allStatic) {
          const name = node.callee.name;
          callCounts.set(name, (callCounts.get(name) ?? 0) + 1);
        }
      }
    },
  });

  return Array.from(callCounts.entries())
    .filter(([, count]) => count >= 2)
    .map(([name, calls]) => ({
      name,
      calls,
      hasDef: definedNames.has(name),
    }))
    .sort((a, b) => {
      if (a.hasDef !== b.hasDef) return a.hasDef ? -1 : 1;
      return b.calls - a.calls;
    })
    .slice(0, 8);
}

/**
 * Execute enabled built-in & user-defined AST plugins safely with loop-guard instrumentation.
 */
function runAstPlugins(
  ast: t.File,
  plugins: AstPlugin[] | undefined
): { changed: boolean; feedback: PluginExecutionFeedback[] } {
  const feedback: PluginExecutionFeedback[] = [];
  if (!plugins || plugins.length === 0) return { changed: false, feedback };

  let anyChanged = false;
  const activePlugins = plugins.filter((p) => p.enabled && p.code.trim());

  for (const plugin of activePlugins) {
    let changes = 0;
    const helpers = {
      visit: visitNode,
      generate: (node: t.Node) => generate(node, { compact: false, comments: true }).code,
      extractStatic: extractStaticValue,
      makeLiteral: makeLiteralNode,
      evalSafe: (code: string, names: string[]) => evalSetupInSandboxDetailed(code, names),
      markChanged: (n = 1) => {
        changes += n;
      },
    };

    try {
      const guarded = instrumentCodeWithLoopGuard(plugin.code, 400_000);
      const runner = new Function(
        'ast',
        't',
        'helpers',
        'window',
        'document',
        'fetch',
        'XMLHttpRequest',
        'localStorage',
        'sessionStorage',
        `"use strict";\nlet __hb_loop_guard__ = 0;\n${guarded}`
      );
      runner(ast, t, helpers, undefined, undefined, undefined, undefined, undefined, undefined);
      if (changes > 0) anyChanged = true;
      feedback.push({
        id: plugin.id,
        name: plugin.name,
        ok: true,
        changes,
      });
    } catch (err) {
      feedback.push({
        id: plugin.id,
        name: plugin.name,
        ok: false,
        changes,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { changed: anyChanged, feedback };
}

export function deobfuscateJavaScript(
  inputCode: string,
  options: DeobfuscateOptions = DEFAULT_DEOBFUSCATE_OPTIONS
): DeobfuscateResult {
  const startedAt = performance.now();
  const stats: DeobfuscateStats = {
    rounds: 0,
    decodedLiterals: 0,
    stringArrayCalls: 0,
    foldedConstants: 0,
    inlinedProxies: 0,
    unflattenedFlows: 0,
    removedDeadBranches: 0,
    bracketToDot: 0,
    splitSequences: 0,
    renamedVars: 0,
    elapsedMs: 0,
  };

  if (!inputCode.trim()) {
    return { ok: true, code: '', stats, cryptoHints: [], decoderFeedback: [], decoderCandidates: [], pluginFeedback: [] };
  }

  let ast: t.File;
  try {
    ast = parse(inputCode, {
      sourceType: 'unambiguous',
      allowReturnOutsideFunction: true,
      allowImportExportEverywhere: true,
      allowSuperOutsideMethod: true,
      errorRecovery: true,
      plugins: ['jsx', 'typescript', 'decorators-legacy'],
    });
  } catch (err) {
    return {
      ok: false,
      code: '',
      error: err instanceof Error ? err.message : 'JS 语法解析失败',
      stats: { ...stats, elapsedMs: Math.round(performance.now() - startedAt) },
      cryptoHints: [],
      decoderFeedback: [],
      decoderCandidates: [],
      pluginFeedback: [],
    };
  }

  try {
    const targetNames = parseTargetDecoderNames(options.targetDecoders);
    const feedbackMap = new Map<string, DecoderFeedback>();

    // Iterative fixpoint passes (up to 6 rounds) so peeled layers unlock subsequent simplifications!
    for (let round = 1; round <= 6; round++) {
      stats.rounds = round;
      let roundChanged = false;

      if (options.decodeLiterals && passDecodeLiterals(ast, stats)) roundChanged = true;
      if (options.splitSequenceExpr && passSplitSequences(ast, stats)) roundChanged = true;
      if (options.foldConstants && passPropagateLocalConstants(ast, stats)) roundChanged = true;
      if (options.inlineProxyObjects && passInlineProxyObjects(ast, stats)) roundChanged = true;
      if (options.foldConstants && passFoldConstants(ast, stats)) roundChanged = true;
      if (options.removeDeadCode && passRemoveDeadCode(ast, stats)) roundChanged = true;
      if (targetNames.length > 0 && passRestoreTargetedDecoders(ast, inputCode, targetNames, stats, feedbackMap)) {
        roundChanged = true;
      }
      if (options.restoreStringArray && passRestoreStringArray(ast, stats)) roundChanged = true;
      if (options.foldConstants && passFoldConstants(ast, stats)) roundChanged = true;
      if (options.inlineProxyObjects && passInlineProxyObjects(ast, stats)) roundChanged = true;
      if (options.unflattenControlFlow && passUnflattenControlFlow(ast, stats)) roundChanged = true;
      if (options.removeDeadCode && passRemoveDeadCode(ast, stats)) roundChanged = true;
      if (options.bracketToDot && passBracketToDot(ast, stats)) roundChanged = true;
      if (options.splitSequenceExpr && passSplitSequences(ast, stats)) roundChanged = true;

      if (!roundChanged) break;
    }

    // Run enabled built-in / custom AST plugins
    const pluginRes = runAstPlugins(ast, options.plugins);
    if (pluginRes.changed) {
      if (options.foldConstants) passFoldConstants(ast, stats);
      if (options.removeDeadCode) passRemoveDeadCode(ast, stats);
      if (options.bracketToDot) passBracketToDot(ast, stats);
    }

    if (options.renameHexVars) {
      passRenameHexVars(ast, stats);
    }

    const decoderCandidates = scanDecoderCandidates(ast);

    const output = generate(ast, {
      comments: true,
      compact: false,
      jsescOption: { minimal: true },
    }).code;

    stats.elapsedMs = Math.round(performance.now() - startedAt);
    const cryptoHints = scanCryptoHints(output);
    const decoderFeedback = targetNames
      .map((name) => feedbackMap.get(name))
      .filter((item): item is DecoderFeedback => Boolean(item));

    return {
      ok: true,
      code: output,
      stats,
      cryptoHints,
      decoderFeedback,
      decoderCandidates,
      pluginFeedback: pluginRes.feedback,
    };
  } catch (err) {
    return {
      ok: false,
      code: '',
      error: err instanceof Error ? err.message : '解混淆过程发生异常',
      stats: { ...stats, elapsedMs: Math.round(performance.now() - startedAt) },
      cryptoHints: [],
      decoderFeedback: [],
      decoderCandidates: [],
      pluginFeedback: [],
    };
  }
}

export const DEMO_OBFUSCATED_JS = `var _0x4a1f = ['\\x65\\x6e\\x63\\x72\\x79\\x70\\x74', '\\x6d\\x64\\x35', '\\x73\\x70\\x6c\\x69\\x74', '\\x73\\x69\\x67\\x6e', '\\x74\\x6f\\x6b\\x65\\x6e', '\\x32\\x7c\\x30\\x7c\\x31', '\\x48\\x75\\x61\\x6e\\x67\\x42\\x6f\\x78'];
(function (_0x2b1c, _0x5f9d) {
  while (--_0x5f9d) {
    _0x2b1c['push'](_0x2b1c['shift']());
  }
})(_0x4a1f, 0x3);
function _0x1e8a(_0x11, _0x22) {
  _0x11 = _0x11 - 0x10;
  return _0x4a1f[_0x11];
}
function buildSign(_0x3a91, _0x7c12) {
  var _0xobj = {
    'xKjPq': function (_0xa, _0xb) { return _0xa + _0xb; },
    'mNpQr': _0x1e8a(0x14),
    'zAbCd': function (_0xfn, _0xarg) { return _0xfn(_0xarg); }
  };
  var _0xord = _0x1e8a(0x13)[_0x1e8a(0x10)]('|'), _0xidx = 0x0;
  while (!![]) {
    switch (_0xord[_0xidx++]) {
      case '0':
        var _0xraw = _0xobj['xKjPq'](_0x3a91, _0x7c12);
        continue;
      case '1':
        if (0x10 + 0x5 === 0x15) {
          return _0xobj['zAbCd'](CryptoJS[_0x1e8a(0x15)], _0xobj['xKjPq'](_0xraw, _0xobj['mNpQr']));
        } else {
          return 'dead_branch';
        }
        continue;
      case '2':
        var _0xts = Date['now'](), _0xflag = !![];
        continue;
    }
    break;
  }
}`;
