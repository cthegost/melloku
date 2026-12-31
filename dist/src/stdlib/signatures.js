"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.standardSignatures = void 0;
exports.standardSignatures = new Map([
    ['int_array_new', [{ params: ['int'], result: 'int_array' }]],
    ['int_array_length', [{ params: ['int_array'], result: 'int' }]],
    ['int_array_get', [{ params: ['int_array', 'int'], result: 'int' }]],
    ['int_array_set', [{ params: ['int_array', 'int', 'int'], result: 'int' }]],
    ['string_length', [{ params: ['string'], result: 'int' }]],
    ['string_slice', [{ params: ['string', 'int', 'int'], result: 'string' }]],
    ['is_int', [{ params: ['string'], result: 'bool' }]],
    ['parse_int', [{ params: ['string'], result: 'int' }]],
    ['to_string', [{ params: ['int'], result: 'string' }, { params: ['bool'], result: 'string' }, { params: ['f64'], result: 'string' }]],
    ['to_f64', [{ params: ['int'], result: 'f64' }]],
    ['to_int', [{ params: ['f64'], result: 'int' }]],
    ['sqrt', [{ params: ['f64'], result: 'f64' }]],
    ['is_finite', [{ params: ['f64'], result: 'bool' }]],
    ['read_line', [{ params: [], result: 'string' }]],
    ['print', [{ params: ['int'], result: 'int' }, { params: ['bool'], result: 'bool' }, { params: ['string'], result: 'string' }, { params: ['f64'], result: 'f64' }]],
]);
