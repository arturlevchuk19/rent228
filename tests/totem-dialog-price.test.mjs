import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { Children, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const exports = {};
let enteredHeight;
const source = readFileSync('src/components/dialogs/TotemDialog.tsx', 'utf8');
new Function('exports', 'require', ts.transpile(source, {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX,
}))(exports, name => name === 'react' ? { useState: () => [enteredHeight, () => {}] } : require(name));

function getAddButton(node) {
  if (!isValidElement(node)) return;
  if (node.type === 'button' && node.props.children === 'Добавить') return node;
  for (const child of Children.toArray(node.props.children)) {
    const button = getAddButton(child);
    if (button) return button;
  }
}

function checkPrice(name, height, isMonototem, expected, addsUpperElement = false) {
  enteredHeight = height;
  const saved = [];
  const dialog = exports.TotemDialog({
    equipment: { name }, isOpen: true, isMonototem, onClose() {}, onConfirm: result => saved.push(result),
  });
  const markup = renderToStaticMarkup(dialog);
  assert.ok(markup.includes('$' + expected.toFixed(2)));
  assert.equal(markup.includes('Верхний Т-образный элемент'), addsUpperElement);
  getAddButton(dialog).props.onClick();
  assert.deepEqual(saved, [{ quantity: 1, customName: height + 'м', customPrice: expected }]);
  return markup;
}

test('adds one dollar for the top element for Cyrillic and Latin T', () => {
  for (const name of ['Монототем тип "Т"', 'Монототем тип «Т»', 'Монототем тип "T"']) {
    checkPrice(name, '2.5', true, 8, true);
    checkPrice(name, '2.6', true, 9, true);
  }
});

test('shows the base, pipe and top element prices for a three-metre type T totem', () => {
  const markup = checkPrice('Монототем тип "Т"', '3', true, 9, true);
  assert.match(markup, /<dt>Основание<\/dt><dd[^>]*>\$5<\/dd>/);
  assert.match(markup, /<dt>Труба 3 м<\/dt><dd[^>]*>\$3<\/dd>/);
  assert.match(markup, /<dt>Верхний Т-образный элемент<\/dt><dd[^>]*>\$1<\/dd>/);
  assert.match(markup, /<dt>Итого<\/dt><dd[^>]*>\$9\.00<\/dd>/);
});

test('preserves standard and non-T totem prices', () => {
  checkPrice('Монототем', '2.5', true, 7);
  checkPrice('Монототем тип Тест', '2.5', true, 7);
  checkPrice('Тотем', '2', false, 10);
  checkPrice('Тотем', '2.5', false, 15);
});
