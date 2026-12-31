"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.standardSignatures = void 0;
exports.standardSignatures = new Map([
    ['int_array_new', [{ params: ['int'], result: 'int_array' }]],
    ['int_array_length', [{ params: ['int_array'], result: 'int' }]],
    ['int_array_get', [{ params: ['int_array', 'int'], result: 'int' }]],
    ['int_array_set', [{ params: ['int_array', 'int', 'int'], result: 'int' }]],
    ['f64_array_new', [{ params: ['int'], result: 'f64_array' }]],
    ['f64_array_length', [{ params: ['f64_array'], result: 'int' }]],
    ['f64_array_get', [{ params: ['f64_array', 'int'], result: 'f64' }]],
    ['f64_array_set', [{ params: ['f64_array', 'int', 'f64'], result: 'f64' }]],
    ['string_length', [{ params: ['string'], result: 'int' }]],
    ['text::find', [{ params: ['string', 'string'], result: 'int' }]],
    ['string_slice', [{ params: ['string', 'int', 'int'], result: 'string' }]],
    ['is_int', [{ params: ['string'], result: 'bool' }]],
    ['parse_int', [{ params: ['string'], result: 'int' }]],
    ['to_string', [{ params: ['int'], result: 'string' }, { params: ['bool'], result: 'string' }, { params: ['f64'], result: 'string' }]],
    ['to_f64', [{ params: ['int'], result: 'f64' }]],
    ['to_int', [{ params: ['f64'], result: 'int' }]],
    ['sqrt', [{ params: ['f64'], result: 'f64' }]],
    ['is_finite', [{ params: ['f64'], result: 'bool' }]],
    ['io::arg_count', [{ params: [], result: 'int' }]],
    ['io::arg', [{ params: ['int'], result: 'string' }]],
    ['io::has_line', [{ params: [], result: 'bool' }]],
    ['read_line', [{ params: [], result: 'string' }]],
    ['print', [{ params: ['int'], result: 'int' }, { params: ['bool'], result: 'bool' }, { params: ['string'], result: 'string' }, { params: ['f64'], result: 'f64' }]],
]);
