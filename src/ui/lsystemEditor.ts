// Text boxes for an L-system's axiom, rules and drawing letters, with
// mistakes shown under them (pointing at the spot) and a short reference.
// Styled like the formula editor.

import type { LSystemError, LSystemField } from '../fractals/lsystem/lsystem';

export interface LSystemText {
  axiom: string;
  rules: string;
  draw: string;
}

const NAMES: Record<LSystemField, string> = { axiom: 'Axiom', rules: 'Rules', draw: 'Draw with' };

export class LSystemEditor {
  readonly element = document.createElement('div');
  private boxes: Record<LSystemField, HTMLInputElement | HTMLTextAreaElement>;
  private error = document.createElement('div');

  constructor(
    private get: () => LSystemText,
    onInput: (text: LSystemText) => void,
  ) {
    this.element.className = 'formula-editor lsystem-editor';
    const axiom = this.field('Axiom', input('e.g. F--F--F'), 'Where the turtle starts');
    const rules = this.field('Rules', document.createElement('textarea'), 'One rule per line, e.g. F = F+F--F+F');
    rules.rows = 3;
    rules.placeholder = 'e.g. F = F+F--F+F';
    const draw = this.field('Draw with', input('e.g. F'), 'Letters that draw a line as the turtle moves');
    this.boxes = { axiom, rules, draw };
    this.error.className = 'formula-error';
    this.error.hidden = true;

    const help = document.createElement('details');
    help.className = 'formula-help';
    help.innerHTML = '<summary>How does it work?</summary>';
    const body = document.createElement('div');
    body.append(
      text('Each step replaces every symbol by its rule, starting from the axiom; then a turtle reads the result:'),
      line('F (draw letters)', 'move forward one step, drawing'),
      line('f (lowercase)', 'move forward without drawing'),
      line('+  −', 'turn left / right by the angle'),
      line('|', 'turn around'),
      line('[  ]', 'remember where we are / go back there (branches)'),
      line('X, Y, …', 'other letters only steer the rewriting'),
      text('Rules: one per line, like F = F+F--F+F (-> also works). Too many lines for the limit? The deepest depth that fits is drawn.'),
    );
    help.append(body);
    this.element.append(this.error, help);

    for (const box of [axiom, rules, draw]) {
      box.addEventListener('input', () => onInput({ axiom: axiom.value, rules: rules.value, draw: draw.value }));
    }
    this.refresh();
  }

  private field<T extends HTMLInputElement | HTMLTextAreaElement>(label: string, box: T, title: string): T {
    const row = document.createElement('label');
    row.className = 'formula-row';
    row.title = title;
    const name = document.createElement('span');
    name.textContent = label;
    box.spellcheck = false;
    box.autocomplete = 'off';
    row.append(name, box);
    this.element.append(row);
    return box;
  }

  /**
   * Show the current text. A box the user is typing in is left alone (so
   * the cursor doesn't jump) unless `force` is set, e.g. for a loaded preset.
   */
  refresh(force = false): void {
    const t = this.get();
    for (const k of Object.keys(this.boxes) as LSystemField[]) {
      const box = this.boxes[k];
      if (force || document.activeElement !== box) box.value = t[k];
    }
  }

  /** Show a mistake under the box it's in, with a caret at its position, or clear it. */
  showError(err: LSystemError | null): void {
    for (const k of Object.keys(this.boxes) as LSystemField[]) this.boxes[k].classList.toggle('bad', err?.field === k);
    this.error.hidden = !err;
    if (!err) return;
    // Show only the line the mistake is on.
    const all = this.boxes[err.field].value;
    const pos = Math.min(err.pos, all.length);
    const lineStart = all.lastIndexOf('\n', pos - 1) + 1;
    const lineEnd = all.indexOf('\n', pos);
    const lineText = all.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
    const pre = document.createElement('pre');
    pre.textContent = `${lineText}\n${' '.repeat(pos - lineStart)}^`;
    const msg = document.createElement('div');
    msg.textContent = `${NAMES[err.field]}: ${err.message}`;
    this.error.replaceChildren(pre, msg);
  }
}

function input(placeholder: string): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'text';
  el.placeholder = placeholder;
  return el;
}

function line(code: string, what: string): HTMLElement {
  const row = document.createElement('div');
  const c = document.createElement('code');
  c.textContent = code;
  row.append(c, ` ${what}`);
  return row;
}

function text(s: string): HTMLElement {
  const p = document.createElement('div');
  p.textContent = s;
  return p;
}
