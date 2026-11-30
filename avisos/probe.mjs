import { SA } from './lib.mjs';
console.log('SAEMAIL', String(SA.client_email || '').split('@').join(' (arroba) '));
