// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/** Characters that are invisible or change the reading direction, so code can look different from what it does. */
export const countHiddenCharacters = (text: string): number => text.match(HIDDEN)?.length ?? 0;

/** Makes such characters visible, for example as [U+202E]. */
export const showHiddenCharacters = (text: string): string =>
  text.replace(HIDDEN, (character) => `[U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
