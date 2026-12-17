import ts from 'typescript';

export interface TestTitle {
  readonly file: string;
  readonly line: number;
  /** Static text of the title; null when the title is not a literal. */
  readonly title: string | null;
}

const TEST_FUNCTIONS = new Set(['it', 'test']);
const FACTORY_MODIFIERS = new Set(['each', 'for']);

function rootName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr) || ts.isCallExpression(expr)) {
    return rootName(expr.expression);
  }
  return null;
}

function literalText(arg: ts.Expression | undefined): string | null {
  if (!arg) return null;
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text;
  if (ts.isTemplateExpression(arg)) return arg.head.text;
  return null;
}

/** Every `it(...)` / `test(...)` title in a test file, including `.skip`, `.only` and `.each(...)(...)`. */
export function findTestTitles(file: string, source: string): TestTitle[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const titles: TestTitle[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isFactory =
        ts.isPropertyAccessExpression(callee) && FACTORY_MODIFIERS.has(callee.name.text);
      const name = rootName(callee);
      if (name && TEST_FUNCTIONS.has(name) && !isFactory) {
        titles.push({
          file,
          line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          title: literalText(node.arguments[0]),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return titles;
}
