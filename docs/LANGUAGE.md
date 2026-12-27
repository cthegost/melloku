# Melloku 0.2 language reference

The [detailed specification](../SPEC.md) describes the checked semantics and ABIs. This is a compact introduction to the implemented features.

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
| bool | true/false; conditions require bool, logical && and \|\| short circuit |
| string | Immutable UTF-8 source values; concatenate with +, compare equality, Unicode scalar length/slice (not grapheme count, no normalization) |
| int_array | Fixed length mutable int array; zero-based, max 1,000,000 elements and bounds checks; shared references on assignment/passing |

## Syntax overview

~~~ebnf
program   = { import }, { function }, EOF ;
import    = "import", string_literal, ";" ;
function  = "fn", identifier, "(", [ parameter, { ",", parameter } ], ")", ":", type, block ;
parameter = identifier, ":", type ;
type      = "int" | "bool" | "string" | "int_array" ;
block     = "{", { statement }, "}" ;
statement = "let", identifier, "=", expression, ";"
          | identifier, "=", expression, ";"
          | "return", expression, ";"
          | "if", "(", expression, ")", block, [ "else", block ]
          | "while", "(", expression, ")", block
          | expression, ";" ;
expression = or ;
or = and, { "||", and } ;
and = equality, { "&&", equality } ;
equality = comparison, { ("==" | "!="), comparison } ;
comparison = term, { ("<" | "<=" | ">" | ">="), term } ;
term = factor, { ("+" | "-"), factor } ;
factor = unary, { ("*" | "/" | "%"), unary } ;
unary = ("!" | "-"), unary | primary ;
primary = integer | string_literal | "true" | "false"
        | identifier, [ "(", [ expression, { ",", expression } ], ")" ]
        | "(", expression, ")" ;
~~~

Identifiers use ASCII letters, digits and underscore (not starting with a digit). Evaluation order is left-to-right. import "other.mku"; resolves the exact relative file; .vibe is equally readable, no automatic extension fallback. Duplicate function names are errors.

## Built-ins
- print(value): int/bool/string, returns same type; writes a newline.
- read_line():string, parse_int(text:string):int, is_int(text:string):bool.
- to_string_int(value:int):string, to_string_bool(value:bool):string.
- string_length(text:string):int, string_slice(text:string,start:int,end:int):string, half-open Unicode scalar indices.
- int_array_new(n:int):int_array, int_array_length(array:int_array):int, int_array_get(array:int_array,index:int):int, int_array_set(array:int_array,index:int,value:int):int.

Diagnostics contain file, line, column. Resource controls apply per execution or exported call; see P0/P1 in SPEC.md. They do not replace process isolation.

## Execution backends
AST is the canonical CLI default. IR is a typed internal API. WASM packages require the compatible bundled host and preserve the metered ABI v1 (old vibe symbol names are intentional). Native AOT is opt-in for selected functions exported as integer arguments/result, using int/bool/int_array and integer/bool output; not arbitrary IR, arbitrary C, or the full language. Native stock default, S1 optional. Explicit supported 64-bit platform targets in README.
