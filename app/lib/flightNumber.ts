// What reads as a flight number while it is being typed: CA1590, CCA1590, and
// the airline by name, 国航1590 or Cathay Pacific 251. The server says which
// airline that is.
const TYPED = /^(?:(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})\s?-?|[\p{Script=Han}]{2,8}\s?(?:(?:[A-Z][A-Z0-9]|[0-9][A-Z])\s?)?|[A-Z][A-Z ]{3,24}\s?)\d{1,4}[A-Z]?(?:次|航班|次航班)?$/iu;
export const readsAsNumber = (text: string) => TYPED.test(text);
