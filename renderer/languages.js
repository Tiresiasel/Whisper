const primary = [
  ['English', 'English'],
  ['English (UK)', 'English (UK)'],
  ['English (US)', 'English (US)'],
  ['Chinese (Simplified)', '简体中文'],
  ['Chinese (Traditional)', '繁體中文'],
  ['Chinese (Hong Kong)', '繁體中文（香港）'],
  ['Japanese', '日本語'],
  ['Korean', '한국어'],
  ['French', 'Français'],
  ['German', 'Deutsch'],
  ['Spanish', 'Español'],
  ['Portuguese', 'Português'],
  ['Italian', 'Italiano'],
  ['Portuguese (Brazil)', 'Português (Brasil)'],
  ['French (Canada)', 'Français (Canada)'],
  ['Spanish (Mexico)', 'Español (México)'],
];
const english = new Intl.DisplayNames('en', { type: 'language' });
const chinese = new Intl.DisplayNames('zh-CN', { type: 'language' });
const codes =
  'af sq am ar hy as az eu be bn bs bg my ca hr cs da nl et fi gl ka el gu ht ha he hi hu is id ga jv kn kk km lo lv lt mk ms ml mt mr mn ne no fa pl pa ro ru sr sk sl sw sv ta te th tr uk ur uz vi cy yo zu'.split(
    ' ',
  );
export const languages = [...primary, ...codes.map((k) => [english.of(k), chinese.of(k)])];
export const regionalOptions = [
  ['Chinese', ['Simplified Chinese', 'Traditional Chinese (Taiwan)', 'Traditional Chinese (Hong Kong)']],
  ['English', ['English (US)', 'English (UK)', 'English (Australia)', 'English (Canada)']],
  ['Spanish', ['Spanish (Spain)', 'Spanish (Mexico)', 'Spanish (Latin America)']],
  ['French', ['French (France)', 'French (Canada)']],
  ['Portuguese', ['Portuguese (Brazil)', 'Portuguese (Portugal)']],
];
export const languageLabel = (name, locale = 'en') =>
  locale.startsWith('en') ? name : languages.find(([value]) => value === name)?.[1] || name;
