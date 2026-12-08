// Text boxes for typing a formula and its starting value, with errors shown
// under them (pointing at the spot) and a short reference of what's allowed.

import { FUNCTIONS, FUNCTION_HELP, type FormulaError } from '../formula/parse';

export class FormulaEditor {
  readonly element = document.createElement('div');
  private formula: HTMLInputElement;
  private start: HTMLInputElement;
  private error = document.createElement('div');

  constructor(
    private get: () => { formula: string; start: string },
    onInput: (formula: string, start: string) => void,
  ) {
    this.element.className = 'formula-editor';
    this.formula = this.field('Next z =', 'e.g. z^2 + c');
    this.start = this.field('Start z₀ =', 'e.g. 0', 'Starting z for the main picture (Julia sets start at the pixel)');
    this.error.className = 'formula-error';
    this.error.hidden = true;

    const help = document.createElement('details');
    help.className = 'formula-help';
    help.innerHTML = '<summary>What can I type?</summary>';
    const body = document.createElement('div');
    body.append(
      line('z, c', 'the current value and the point (in Julia sets, c is fixed)'),
      line('2, 0.5, 1e-3, 0.3i', 'numbers; i, pi, e are constants'),
      line('+ − * / ^', 'with the usual order; 2z means 2*z'),
      ...FUNCTIONS.map((f) => line(`${f}(…)`, FUNCTION_HELP[f])),
    );
    help.append(body);

    this.element.append(this.error, help);
    for (const input of [this.formula, this.start]) {
      input.addEventListener('input', () => onInput(this.formula.value, this.start.value));
    }
    this.refresh();
  }

  private field(label: string, placeholder: string, title?: string): HTMLInputElement {
    const row = document.createElement('label');
    row.className = 'formula-row';
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.placeholder = placeholder;
    if (title) row.title = title;
    row.append(name, input);
    this.element.append(row);
    return input;
  }

  /**
   * Show the current text. A box the user is typing in is left alone (so
   * the cursor doesn't jump) unless `force` is set, e.g. for a loaded preset.
   */
  refresh(force = false): void {
    const { formula, start } = this.get();
    if (force || document.activeElement !== this.formula) this.formula.value = formula;
    if (force || document.activeElement !== this.start) this.start.value = start;
  }

  /** Show a mistake under the box it's in, with a caret at its position, or clear it. */
  showError(err: FormulaError | null): void {
    this.formula.classList.toggle('bad', err?.field === 'formula');
    this.start.classList.toggle('bad', err?.field === 'start');
    this.error.hidden = !err;
    if (!err) return;
    const text = err.field === 'start' ? this.start.value : this.formula.value;
    const pos = Math.min(err.pos, text.length);
    const pre = document.createElement('pre');
    pre.textContent = `${text}\n${' '.repeat(pos)}^`;
    const msg = document.createElement('div');
    msg.textContent = `${err.field === 'start' ? 'Start z₀' : 'Formula'}: ${err.message}`;
    this.error.replaceChildren(pre, msg);
  }
}

function line(code: string, what: string): HTMLElement {
  const row = document.createElement('div');
  const c = document.createElement('code');
  c.textContent = code;
  row.append(c, ` ${what}`);
  return row;
}
