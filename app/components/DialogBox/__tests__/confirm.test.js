/**
 * @jest-environment jsdom
 */
import { createElement } from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import { act } from 'react-dom/test-utils';
import Confirm from '../components/Confirm';

const charCodes = { Enter: 13, ' ': 32 };

let container;
let onClickHandler;

const dispatchKey = (target, type, key, init) =>
  target.dispatchEvent(
    new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init })
  );

/**
 * Presses a key on the focused element. jsdom does not click the focused button
 * as Chromium does: on the keypress of Enter and on the keyup of Space, unless
 * the default action is prevented.
 */
const press = (key, { repeat = false } = {}) => {
  const target = document.activeElement;
  const isButton = target.tagName === 'BUTTON';

  act(() => {
    const isKeyDownAllowed = dispatchKey(target, 'keydown', key, { repeat });
    const isKeyPressAllowed =
      isKeyDownAllowed &&
      charCodes[key] !== undefined &&
      dispatchKey(target, 'keypress', key, {
        charCode: charCodes[key],
        repeat,
      });

    if (isButton && key === 'Enter' && isKeyPressAllowed) {
      target.click();
    }

    const isKeyUpAllowed = dispatchKey(target, 'keyup', key);

    if (isButton && key === ' ' && isKeyUpAllowed) {
      target.click();
    }
  });
};

const button = (label) =>
  [...document.querySelectorAll('button')].find(
    ({ textContent }) => textContent === label
  );

const focus = (label) => act(() => button(label).focus());

beforeEach(() => {
  jest.useFakeTimers();
  onClickHandler = jest.fn();
  container = document.body.appendChild(document.createElement('div'));

  act(() => {
    render(
      createElement(Confirm, { trigger: true, bodyText: '', onClickHandler }),
      container
    );
  });
});

afterEach(() => {
  act(() => {
    unmountComponentAtNode(container);
  });
  container.remove();
  jest.useRealTimers();
});

describe('confirm dialog', () => {
  it('is confirmed by Enter when it opens', () => {
    expect(document.activeElement.contains(button('Yes'))).toBe(true);

    press('Enter');

    expect(onClickHandler.mock.calls).toEqual([[true]]);
  });

  it.each([
    ['Enter', 'No', false],
    ['Enter', 'Yes', true],
    ['Space', 'No', false],
    ['Space', 'Yes', true],
  ])('answers once to %s on "%s"', (name, label, isConfirmed) => {
    focus(label);
    press(name === 'Space' ? ' ' : name);

    expect(onClickHandler.mock.calls).toEqual([[isConfirmed]]);
  });

  it.each([
    ['No', false],
    ['Yes', true],
  ])('answers once to a click on "%s"', (label, isConfirmed) => {
    act(() => button(label).click());

    expect(onClickHandler.mock.calls).toEqual([[isConfirmed]]);
  });

  it.each([['the dialog'], ['No'], ['Yes']])(
    'is denied by Escape with the focus on %s',
    (label) => {
      if (button(label)) {
        focus(label);
      }

      press('Escape');

      expect(onClickHandler.mock.calls).toEqual([[false]]);
    }
  );

  // the key may be held since the dialog was opened, or opened again, by it
  it.each([['the dialog'], ['No'], ['Yes']])(
    'ignores Enter while it is held with the focus on %s',
    (label) => {
      if (button(label)) {
        focus(label);
      }

      press('Enter', { repeat: true });
      press('Enter', { repeat: true });
      expect(onClickHandler).not.toHaveBeenCalled();

      press('Enter');
      expect(onClickHandler.mock.calls).toEqual([[label !== 'No']]);
    }
  );

  it('ignores the other keys', () => {
    press(' ');

    expect(onClickHandler).not.toHaveBeenCalled();
  });
});
