# Melloku 0.2 language reference

The [detailed specification](../SPEC.md) describes the checked semantics and ABIs. This is a compact introduction to the implemented features. Dev.6–dev.9 change no language syntax: [experimental WASM execution modes](WASM-PERFORMANCE.md) remain explicit opt-ins.

## Program and types

A UTF-8 file contains exact-path imports followed by function declarations. A program begins at main():int, which takes no arguments. Function parameters and result types are explicit. Blocks scope local variables; let creates a mutable variable and the initializer fixes its type. No implicit conversions. All functions are type checked before execution, even unreachable code. A function must explicitly return on every reachable path.

~~~melloku
fn add(a:int,b:int):int { return a+b; }
fn main():int {
  let total=add(2,3);
  if (total==5) { print("five"); } else { print("other"); }
  return 0;
}
~~~

| Type | Semantics |
|---|---|
| int | Signed exact integer, ±9007199254740991; overflow and division/remainder by zero are errors, division truncates toward zero |
| f64 | IEEE binary64, NaN and infinities; explicit conversion to/from int; AST/IR/WASM |
| bool | true/false; conditions require bool, logical && and \|\| short circuit |
| string | Immutable UTF-8 source values; concatenate with +, compare equality, Unicode scalar length/slice (not grapheme count, no normalization) |
| int_array | Fixed length mutable int array; zero-based, max 1,000,000 elements and bounds checks; shared references on assignment/passing |

## Syntax overview

~~~ebnf
program   = { import }, { function | record | enum_decl }, EOF ;
enum_decl = "enum", identifier, "{", variant, { variant }, "}" ;
variant   = identifier, [ "(", type, ")" ], ";" ;
record    = "struct", identifier, "{", field, { field }, "}" ;
field     = identifier, ":", type, ";" ;
import    = "import", string_literal, ";" ;
function  = "fn", identifier, "(", [ parameter, { ",", parameter } ], ")", ":", type, block ;
parameter = identifier, ":", type ;
type      = "int" | "f64" | "bool" | "string" | "int_array" | "f64_array" | identifier ;
block     = "{", { statement }, "}" ;
statement = "let", identifier, "=", expression, ";"
          | identifier, "=", expression, ";"
          | "return", expression, ";"
          | "if", "(", expression, ")", block, [ "else", block ]
          | "while", "(", expression, ")", block
          | "match", "(", expression, ")", "{", arm, { arm }, "}"
          | expression, ";" ;
arm = identifier, ".", identifier, "(", [ identifier ], ")", block ;
expression = or ;
or = and, { "||", and } ;
and = equality, { "&&", equality } ;
equality = comparison, { ("==" | "!="), comparison } ;
comparison = term, { ("<" | "<=" | ">" | ">="), term } ;
term = factor, { ("+" | "-"), factor } ;
factor = unary, { ("*" | "/" | "%"), unary } ;
unary = ("!" | "-"), unary | postfix ;
postfix = primary, { ".", identifier, [ "(", [ expression ], ")" ] } ;
primary = integer | float_literal | string_literal | "true" | "false"
        | identifier, [ "(", [ expression, { ",", expression } ], ")" ]
        | "(", expression, ")" ;
~~~

Identifiers use ASCII letters, digits and underscore (not starting with a digit). Evaluation order is left-to-right. import "other.mku"; resolves the exact relative file; .vibe is equally readable, no automatic extension fallback. Duplicate function names are errors.

## Built-ins
- print(value): int/f64/bool/string, returns same type; writes a newline.
- read_line():string, parse_int(text:string):int, is_int(text:string):bool.
- to_string(value):string (int/f64/bool overloads), to_f64(int):f64, to_int(f64):int, sqrt(f64):f64, is_finite(f64):bool.
- string_length(text:string):int, string_slice(text:string,start:int,end:int):string, half-open Unicode scalar indices.
- int_array_new(n:int):int_array, int_array_length(array:int_array):int, int_array_get(array:int_array,index:int):int, int_array_set(array:int_array,index:int,value:int):int.

Diagnostics contain file, line, column. Resource controls apply per execution or exported call; see P0/P1 in SPEC.md. They do not replace process isolation.

## Execution backends
AST is the canonical CLI default. IR is a typed internal API. WASM packages require the compatible bundled host and preserve the metered ABI v1 (old vibe symbol names are intentional). Native AOT is opt-in for selected functions exported as integer arguments/result, using int/bool/int_array and internal f64 with integer/bool output; not arbitrary IR, arbitrary C, or the full language. Native stock default, S1 optional. Explicit supported 64-bit platform targets in README.

## Experimental f64 candidate (dev.1)

A separate IEEE-754 binary64 type, not a change to checked `int`. Decimal
`1.0` and scientific `1e-3` literals, typed parameters/returns, same-type
arithmetic and comparison, `to_f64(int)`, `to_int(f64)` (checked truncate),
`sqrt(f64)`, `is_finite(f64)`. NaN/Inf and signed zero obey the documented
float rules; no implicit mixing with int. The AST, IR and WASM backends
support these features. The WASM host also supports `callNumeric(name,args)`
for numeric signatures, with original execution limits. Native dev.2 supports internal f64 computation; a public native f64 argument/result or float output formatting is rejected with a source-located diagnostic. See [SPEC.md](../SPEC.md)
for exact semantics and [the fractional ROI example](../examples/roi-overlap.mku).

## Flat immutable nominal records (dev.3)

`struct Point { x:f64; y:f64; }`, `Point(2.5,4.0)`, `p.x`. Type identity is nominal; 1..32 immutable primitive or acyclic nominal fields; no mutation, recursive types, arrays in records, whole-record equality or record host ABI. Constructor charges 16+8*N logical allocation bytes after left-to-right argument evaluation. AST/IR/WASM supported; native rejects selected record graph. See SPEC.md and examples/record-roi.mku.

## Dense f64 arrays (dev.4)

`f64_array_new(int):f64_array`, `f64_array_length(f64_array):int`, `f64_array_get(f64_array,int):f64`, `f64_array_set(f64_array,int,f64):f64`. Fixed 0..1m elements, 16+8*N logical allocation bytes, dense Float64Array, shared mutable guest references, checked indices, no implicit int conversions. Immutable records cannot contain f64 arrays. `callF64Array(name,input)` is an explicit host-only bridge for f64_array → int/f64 signatures; copies nonshared Float64Array view to private budgeted storage, one execution budget, no raw handles. Dev.8 adds a separate `callF64ArrayResult(name,input):Float64Array` for the exact f64_array → f64_array signature; returning an existing handle still creates an independent copy charged for logical allocation and binary payload in the same output budget as text. No raw handles or views escape. [Contract and complete ROI example](ROI-BULK.md). AST/IR/WASM supported. Default int native ABI still rejects array graphs. Dev.9 opt-in stock native f64-array-v1 supports the exact public f64_array → f64_array signature and internal checked arrays, copied raw binary64 file result; [native bulk ABI](native-bulk-lab11.md). See SPEC.md and examples/f64-array-rms.mku.

## Tagged enum and exhaustive match (dev.5)

`enum OptionF64 { Some(f64); None; }`, `OptionF64.Some(1.25)`, `OptionF64.None()`. Nominal immutable value, 1..32 variants, optional single immutable primitive, struct or enum payload. Statement `match (v) {OptionF64.Some(x){...} OptionF64.None(){...}}` must list every variant exactly once. Scrutinee evaluated once, only chosen arm runs, bindings typed and scoped to their arm; no generics, wildcard, or expression match. Constructor logical charge 16/24 bytes. AST/IR/WASM, run-local handles; public host ABI excludes enums. Native selected enum graph rejected. See SPEC.md and examples/enum-roi.mku.

## Streaming input and string search (dev.10)

Use `while(io::has_line()){let line=read_line(); ...}` when the row count is unknown. An empty line is a valid row; invalid data never becomes EOF. `text::find(line,needle):int` returns a scalar offset or -1; an empty needle matches at 0. See the [complete example and host contract](application-core.md).

## Growable record vector (dev.11)

`let frames=vec::new<Frame>(); vec::push(frames,Frame("Intro",16));` creates a typed mutable slot collection. `vec<Frame>` works in function parameters/results; `vec::get` and `vec::pop` return immutable Frame values. `vec::set` replaces a slot with the exact same nominal type; `vec::len` is O(1). Optional initial capacity avoids repeated buffer growth; it is not the length. Assignments share the vector reference. See the [complete grouped report and resource contract](record-vectors.md).

## Indexed record map (dev.12)

`let clips=map::new<Clip>(); map::set(clips,"Intro",Clip(...));` creates a case-sensitive map of immutable records. `map::index(clips,"Intro")` returns the stable slot (or -1). After lookup, `map::get_at`/ `map::set_at` use the slot without another key search. `map::key_at` preserves first insertion order. `map::get` traps on missing keys; use `map::has` or `map::index` first. Both key/slot writes require the exact declared record type. See [resource contract and measured application](record-maps.md).

## CLI argument and output capabilities (dev.13)

`io::arg_count()` counts explicit guest arguments; `io::arg(i)` returns a checked string. Pass arguments after the first --: `melloku run tool.mku --input data.tsv --output report.tsv -- 20 "Intro"`. The optional host-selected output stages existing print output and commits a new file only after success, with the same output byte budget. It does not expose a path, filesystem or ambient environment to the guest. See [complete example and error contract](cli-capabilities.md).
