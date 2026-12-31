import { baseName } from '../../../utils/files';
import { springTruncate } from '../../../utils/funcs';

const MAX_LISTED_NAMES = 5;
const MAX_NAME_LENGTH = 45;

/**
 * Same key for the names which a disk may hold for the same. The capitals also
 * bring together `ß` and `ss`, `ς` and `σ`, or a ligature and its letters. They
 * leave `ẞ` as it is, unlike its lower case.
 */
const nameKey = (name) => name.toLowerCase().toUpperCase().normalize('NFC');

/**
 * description - Names of the sources which would replace each other, as they
 * are all copied to the same folder. Neither macOS nor Android always
 * distinguish the case or the encoding of the accents.
 *
 * @param {[string]} paths
 * @return {[string]}
 */
export const conflictingNames = (paths) => {
  const names = [...new Set(paths)].map((path) =>
    baseName(path).normalize('NFC')
  );
  const counts = new Map();

  names.forEach((name) => {
    const key = nameKey(name);

    counts.set(key, (counts.get(key) ?? 0) + 1);
  });

  return [...new Set(names.filter((name) => counts.get(nameKey(name)) > 1))];
};

/**
 * description - Text of a list of names, which stays short whatever their number
 *
 * @param {[string]} names
 * @return {string}
 */
export const listNames = (names) => {
  const listed = names
    .slice(0, MAX_LISTED_NAMES)
    .map((name) => `"${springTruncate(name, MAX_NAME_LENGTH).truncatedText}"`)
    .join(', ');
  const remaining = names.length - MAX_LISTED_NAMES;

  return remaining > 0 ? `${listed} and ${remaining} more` : listed;
};

/**
 * description - Question asked before a paste which replaces some files or
 * skips some symlinks
 *
 * @param {{isExisting: boolean, symlinkNames: [string]}} paste
 * @return {string}
 */
export const pasteConfirmText = ({ isExisting, symlinkNames }) => {
  if (symlinkNames.length < 1) {
    return 'Replace and merge the existing items?';
  }

  const question = isExisting
    ? 'Copy the other items, and replace and merge the existing ones?'
    : 'Copy the other items?';

  return `Symbolic links cannot be copied and will be skipped: ${listNames(
    symlinkNames
  )}. ${question}`;
};

const countText = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;

const listItems = (files) =>
  listNames(
    files.map(({ path, isNameless }) =>
      isNameless
        ? `${baseName(path)}/(unreadable name)`
        : baseName(path) || path
    )
  );

/**
 * description - Text of a download whose files are not all copied, or whose
 * size is not the expected one
 *
 * @param {{filesCopied: number, files: [{path: string, reason: string, isCopied: boolean, isNameless: boolean}]}|null} data
 * @return {string|null} null without the list of the files
 */
export const incompleteDownloadText = (data) => {
  const { filesCopied, files = [] } = data ?? {};
  const missing = files.filter(({ isCopied }) => !isCopied);
  const toCheck = files.filter(({ isCopied }) => isCopied);

  if (files.length < 1) {
    return null;
  }

  return [
    `${countText(filesCopied, 'file')} copied.`,
    missing.length > 0 &&
      `${countText(missing.length, 'item')} could not be copied: ${listItems(
        missing
      )}.`,
    toCheck.length > 0 &&
      `Check ${countText(
        toCheck.length,
        'file'
      )}, whose size is not the expected one: ${listItems(toCheck)}.`,
  ]
    .filter(Boolean)
    .join(' ');
};
