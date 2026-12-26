export interface AstPlugin {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  builtin?: boolean;
  customized?: boolean;
  code: string;
}

export interface PluginExecutionFeedback {
  id: string;
  name: string;
  ok: boolean;
  changes: number;
  error?: string;
}

export const CUSTOM_PLUGIN_TEMPLATE = `// 可用参数: ast (Babel File), t (@babel/types), helpers
// helpers: { visit(node, { enter, exit }), generate(node), extractStatic(node), makeLiteral(val), evalSafe(code, names), markChanged(n?) }
// 在 enter/exit 中 return 新节点可替换，return null 可删除节点

helpers.visit(ast, {
  enter(node) {
    // 示例：将 foo('bar') 替换为 'baz'
    if (
      t.isCallExpression(node) &&
      t.isIdentifier(node.callee, { name: 'foo' }) &&
      node.arguments.length === 1 &&
      t.isStringLiteral(node.arguments[0], { value: 'bar' })
    ) {
      helpers.markChanged();
      return t.stringLiteral('baz');
    }
  },
});
`;

export const BUILTIN_AST_PLUGINS: AstPlugin[] = [
  {
    id: 'builtin-anti-debug',
    name: '反调试清理',
    description: '移除 debugger 语句、constructor("debugger") 陷阱与 console 劫持',
    enabled: false,
    builtin: true,
    code: `// 移除 debugger 语句、Function("debugger") 调用与含 debugger 的定时器陷阱
helpers.visit(ast, {
  enter(node) {
    if (t.isDebuggerStatement(node)) {
      helpers.markChanged();
      return null;
    }
    if (t.isExpressionStatement(node)) {
      const code = helpers.generate(node);
      // 匹配 setInterval(..., ...) 中直接触发 debugger / constructor("debugger") 的反调试循环
      if (
        t.isCallExpression(node.expression) &&
        t.isIdentifier(node.expression.callee) &&
        (node.expression.callee.name === 'setInterval' || node.expression.callee.name === 'setTimeout') &&
        (code.includes('debugger') || /constructor\\s*\\(\\s*["']debu/.test(code))
      ) {
        helpers.markChanged();
        return null;
      }
      // 匹配独立调用 Function("debugger")() 或 [].constructor.constructor("debugger")()
      if (
        t.isCallExpression(node.expression) &&
        /constructor\\s*\\(\\s*["']debugger["']\\s*\\)|Function\\s*\\(\\s*["']debugger["']\\s*\\)/.test(code) &&
        code.length < 240
      ) {
        helpers.markChanged();
        return null;
      }
    }
  },
});`,
  },
  {
    id: 'builtin-for-var-normalize',
    name: 'For 循环规整',
    description: '清理 JSConfuser/Terser 产生的 for(..., void 0) 尾部冗余与循环体内重复空 var 提升',
    enabled: false,
    builtin: true,
    code: `// 规整 for (a = 1, b = 2, undefined; ...;) { var a; var b; ... }
helpers.visit(ast, {
  enter(node) {
    if (!t.isForStatement(node)) return;
    // 1. 清理 init 末尾无意义的 ", void 0" / ", undefined"
    if (t.isSequenceExpression(node.init) && node.init.expressions.length > 1) {
      const last = node.init.expressions[node.init.expressions.length - 1];
      const isVoidZero =
        (t.isUnaryExpression(last, { operator: 'void' }) && t.isNumericLiteral(last.argument, { value: 0 })) ||
        t.isIdentifier(last, { name: 'undefined' });
      if (isVoidZero) {
        node.init.expressions.pop();
        if (node.init.expressions.length === 1) {
          node.init = node.init.expressions[0];
        }
        helpers.markChanged();
      }
    }
    // 2. 清理循环体开头无初始值的纯占位 var 声明（已在 init 里赋值过的变量）
    if (t.isBlockStatement(node.body) && node.init) {
      const initAssigned = new Set();
      helpers.visit(node.init, {
        enter(n) {
          if (t.isAssignmentExpression(n) && t.isIdentifier(n.left)) {
            initAssigned.add(n.left.name);
          }
        },
      });
      if (initAssigned.size > 0) {
        let removed = 0;
        while (node.body.body.length > 0) {
          const first = node.body.body[0];
          if (
            t.isVariableDeclaration(first, { kind: 'var' }) &&
            first.declarations.every((d) => t.isIdentifier(d.id) && !d.init && initAssigned.has(d.id.name))
          ) {
            node.body.body.shift();
            removed++;
          } else {
            break;
          }
        }
        if (removed > 0) helpers.markChanged(removed);
      }
    }
  },
});`,
  },
  {
    id: 'builtin-logic-to-if',
    name: '逻辑短路转 If',
    description: '将语句级 a && b() / a || b() / a ? b() : c() 转为更易读的 if / else 语句',
    enabled: false,
    builtin: true,
    code: `// 将压缩代码中的语句级逻辑表达式还原为清晰的 if / else
helpers.visit(ast, {
  exit(node) {
    if (!t.isExpressionStatement(node)) return;
    const expr = node.expression;

    if (t.isLogicalExpression(expr)) {
      if (expr.operator === '&&') {
        helpers.markChanged();
        return t.ifStatement(expr.left, t.blockStatement([t.expressionStatement(expr.right)]));
      }
      if (expr.operator === '||') {
        helpers.markChanged();
        return t.ifStatement(
          t.unaryExpression('!', expr.left),
          t.blockStatement([t.expressionStatement(expr.right)])
        );
      }
    }

    if (t.isConditionalExpression(expr)) {
      helpers.markChanged();
      return t.ifStatement(
        expr.test,
        t.blockStatement([t.expressionStatement(expr.consequent)]),
        t.blockStatement([t.expressionStatement(expr.alternate)])
      );
    }
  },
});`,
  },
  {
    id: 'builtin-ts-generator-annotate',
    name: 'TS 状态机标注',
    description: '为 TypeScript 编译的 switch(x.label) 异步状态机标注 await / return / goto 语义',
    enabled: false,
    builtin: true,
    code: `// 识别 TS __generator 状态机: switch (ctx.label) { case 0: ... return [4, promise]; ... return [2, val]; }
helpers.visit(ast, {
  enter(node) {
    if (
      !t.isSwitchStatement(node) ||
      !t.isMemberExpression(node.discriminant) ||
      node.discriminant.computed ||
      !t.isIdentifier(node.discriminant.property, { name: 'label' })
    ) {
      return;
    }
    let hit = 0;
    for (const cs of node.cases) {
      for (const stmt of cs.consequent) {
        if (!t.isReturnStatement(stmt) || !stmt.argument) continue;
        const retArg = t.isArrayExpression(stmt.argument)
          ? stmt.argument
          : t.isSequenceExpression(stmt.argument) &&
              t.isArrayExpression(stmt.argument.expressions[stmt.argument.expressions.length - 1])
            ? stmt.argument.expressions[stmt.argument.expressions.length - 1]
            : null;
        if (!retArg) continue;
        const elems = retArg.elements;
        if (elems.length < 1 || !elems[0] || !t.isNumericLiteral(elems[0])) continue;
        const op = elems[0].value;
        let label = '';
        if (op === 4) label = ' /* await */';
        else if (op === 2) label = ' /* async return */';
        else if (op === 3 && elems[1] && t.isNumericLiteral(elems[1])) label = ' /* goto case ' + elems[1].value + ' */';
        else if (op === 6) label = ' /* throw */';
        else if (op === 7) label = ' /* end finally */';
        if (label) {
          stmt.trailingComments = [{ type: 'CommentBlock', value: label.slice(3, -2) }];
          hit++;
        }
      }
    }
    if (hit > 0) helpers.markChanged(hit);
  },
});`,
  },
  {
    id: 'builtin-webpack-annotate',
    name: 'Webpack 模块标注',
    description: '自动识别 Webpack 模块映射表并为每个模块函数添加清晰的边界注释',
    enabled: false,
    builtin: true,
    code: `// 为 Webpack 模块映射 { 1024: function(e, t, n) { ... } } 添加模块 ID 注释（跳过 OB 代理对象）
helpers.visit(ast, {
  enter(node) {
    if (!t.isObjectExpression(node) || node.properties.length < 3) return;
    let fnProps = 0;
    let proxyLikeFns = 0;
    for (const p of node.properties) {
      if (
        t.isObjectProperty(p) &&
        (t.isNumericLiteral(p.key) || t.isStringLiteral(p.key)) &&
        (t.isFunctionExpression(p.value) || t.isArrowFunctionExpression(p.value)) &&
        p.value.params.length >= 1 &&
        p.value.params.length <= 3
      ) {
        const bodyStmts = t.isBlockStatement(p.value.body) ? p.value.body.body : [];
        const isOneLineReturn = bodyStmts.length === 1 && t.isReturnStatement(bodyStmts[0]);
        if (isOneLineReturn) {
          proxyLikeFns++;
        } else if (bodyStmts.length >= 2) {
          fnProps++;
        }
      }
    }
    if (proxyLikeFns > fnProps || fnProps < 3 || fnProps / node.properties.length < 0.75) return;
    for (const p of node.properties) {
      if (t.isObjectProperty(p) && (t.isNumericLiteral(p.key) || t.isStringLiteral(p.key))) {
        const modId = t.isNumericLiteral(p.key) ? String(p.key.value) : p.key.value;
        p.leadingComments = [{ type: 'CommentBlock', value: ' === Module #' + modId + ' === ' }];
        helpers.markChanged();
      }
    }
  },
});`,
  },
];
