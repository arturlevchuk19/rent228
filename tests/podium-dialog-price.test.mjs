import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { Children, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const exports = {};
let enteredDimensions;
const source = readFileSync('src/components/dialogs/PodiumDialog.tsx', 'utf8');
new Function('exports', 'require', ts.transpile(source, {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX,
}))(exports, name => name === 'react'
  ? { useId: () => 'podium', useState: () => [enteredDimensions.shift(), () => {}] }
  : require(name));

function getAddButton(node) {
  if (!isValidElement(node)) return;
  if (node.type === 'button' && node.props.children === 'Добавить') return node;
  for (const child of Children.toArray(node.props.children)) {
    const button = getAddButton(child);
    if (button) return button;
  }
}

function checkPrice(name, dimensions, expected, surcharge) {
  enteredDimensions = [...dimensions];
  const saved = [];
  const dialog = exports.PodiumDialog({
    equipment: { name, rental_price: 3 }, isOpen: true, onClose() {}, onConfirm: result => saved.push(result),
  });
  const markup = renderToStaticMarkup(dialog);
  assert.ok(markup.includes('$' + expected.toFixed(2)));
  assert.equal(markup.includes('Доплата за высоту свыше 1 м'), surcharge !== undefined);
  if (surcharge !== undefined) {
    assert.ok(markup.includes('+$1 за м²'));
    assert.ok(markup.includes('+$' + surcharge.toFixed(2)));
  }
  getAddButton(dialog).props.onClick();
  assert.deepEqual(saved, [{ quantity: 1, customName: dimensions.join('х') + 'м', customPrice: expected }]);
}

test('applies the area-based surcharge only above one metre', () => {
  checkPrice('Сценический подиум', ['2', '1', '0.9'], 6);
  checkPrice('Сценический подиум', ['2', '1', '1'], 6);
  checkPrice('Сценический подиум', ['2', '1', '1.01'], 8, 2);
  checkPrice('Сценический подиум', ['12', '10', '2'], 480, 120);
  checkPrice('Сценический подиум', ['3', '1.5', '2'], 18, 4.5);
});

test('a step using the same dimensions dialog retains the base price', () => {
  checkPrice('Ступенька из сценических подиумов', ['2', '1', '1.5'], 6);
});
