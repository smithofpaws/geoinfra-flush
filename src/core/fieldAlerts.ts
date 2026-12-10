/** Avisos dos campos numéricos, em palavras próprias. `min` e `max` já vêm como o campo mostra: "0.05", "144.00 px", "40.00 \"". */
export const numberRangeAlert = (min: string, max: string): string => `Type a number from ${min} to ${max}.`;
export const integerRangeAlert = (min: string, max: string): string => `Type a whole number from ${min} to ${max}.`;
export const NUMBER_ALERT = 'Type a number.';
export const INTEGER_ALERT = 'Type a whole number.';
export const POSITIVE_INTEGER_ALERT = 'Type a positive whole number.';
export const MEASUREMENT_ALERT = 'This value is not a measurement.';
