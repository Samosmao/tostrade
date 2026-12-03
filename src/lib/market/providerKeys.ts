/** Never include the supplied value in a validation error. */
export function parseTwelveKeys(raw:string):string[]{
 const keys=raw.split(',').map(key=>key.trim());
 if(keys.length>10 || keys.some(key=>! /^[A-Za-z0-9_-]{4,256}$/.test(key)))throw new Error('Enter 1–10 valid Twelve Data keys separated by commas; empty entries are not allowed.');
 return [...new Set(keys)];
}
