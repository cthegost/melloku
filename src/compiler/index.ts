import { check } from './check';
import { standardSignatures } from '../stdlib/signatures';
import { Location, VibeError } from './diagnostics';
export { Location, VibeError } from './diagnostics';
type Token = { text: string; loc: Location; kind: 'id' | 'int' | 'f64' | 'string' | 'symbol' | 'eof' };
export type Expr = { kind: 'literal'; value: number | boolean | string; literalType?: 'f64'; loc: Location } | { kind: 'variant'; enumName: string; variant: string; args: Expr[]; loc: Location } | { kind: 'field'; target: Expr; name: string; loc: Location } | { kind: 'var'; name: string; loc: Location } | { kind: 'call'; name: string; args: Expr[]; loc: Location } | { kind: 'unary'; op: string; value: Expr; loc: Location } | { kind: 'binary'; op: string; left: Expr; right: Expr; loc: Location };
export type Stmt = { kind: 'let' | 'assign'; name: string; value: Expr; loc: Location } | { kind: 'return' | 'expr'; value: Expr; loc: Location } | { kind: 'match'; value: Expr; arms: MatchArm[]; loc: Location } | { kind: 'if'; condition: Expr; yes: Stmt[]; no: Stmt[]; loc: Location } | { kind: 'while'; condition: Expr; body: Stmt[]; loc: Location };
export type MatchArm = {enumName:string;variant:string;binding?:string;body:Stmt[];loc:Location};
export type EnumType = `enum:${string}`;
export type RecordType = `record:${string}`;
export type RecordVectorType = `vec:${string}`;
export const recordVectorType=(name:string):RecordVectorType=>`vec:${name}`;
export function isRecordVectorType(type:VibeType):type is RecordVectorType{return type.startsWith("vec:");}
export function isVectorCall(name:string):boolean{return name.startsWith("vec::")&&/^vec::(?:new<[A-Za-z_][A-Za-z0-9_]*>|len|push|get|set|pop)$/.test(name);}
export type RecordMapType = `map:${string}`;
export const recordMapType=(name:string):RecordMapType=>`map:${name}`;
export function isRecordMapType(type:VibeType):type is RecordMapType{return type.startsWith("map:");}
export function isMapCall(name:string):boolean{return name.startsWith("map::")&&/^map::(?:new<[A-Za-z_][A-Za-z0-9_]*>|len|has|index|get|set|get_at|set_at|key_at)$/.test(name);}
export type VibeType = 'int' | 'f64' | 'bool' | 'string' | 'int_array' | 'f64_array' | RecordType | EnumType | RecordVectorType | RecordMapType;
export type EnumDecl = {name:string;variants:{name:string;payload?:VibeType;loc:Location}[];loc:Location};
export type RecordDecl = {name:string; fields:Parameter[]; loc:Location};
export const recordType=(name:string):RecordType=>`record:${name}`;
export function isRecordType(type:VibeType):type is RecordType {return type.startsWith('record:');}
export const enumType=(name:string):EnumType=>`enum:${name}`;
export function isEnumType(type:VibeType):type is EnumType {return type.startsWith('enum:');}
export function displayType(type:VibeType):string {return isRecordMapType(type)?`map<${type.slice(4)}>`:isRecordVectorType(type)?`vec<${type.slice(4)}>`:isRecordType(type)?type.slice(7):isEnumType(type)?type.slice(5):type;}
export type Parameter = { name: string; type: VibeType; loc: Location };
export type Fn = { name: string; params: Parameter[]; result: VibeType; body: Stmt[]; loc: Location };
export type Program = { functions: Fn[]; records?:RecordDecl[]; enums?:EnumDecl[] };
const keywords = new Set(['import','fn','let','return','if','else','while','true','false','int','bool','string','int_array']);
function lex(source: string, file: string): Token[] {
  const tokens: Token[] = []; let i = 0, line = 1, column = 1;
  const advance = (): string => { const c = source[i++] ?? ''; if (c === '\n') { line++; column = 1; } else column++; return c; };
  while (i < source.length) {
    const c = source[i] ?? ''; const loc = {file,line,column};
    if (/\s/.test(c)) { advance(); continue; }
    if (c === '/' && source[i+1] === '/') { while (i < source.length && source[i] !== '\n') advance(); continue; }
    if (c === '"') {
      advance(); let text=''; let closed=false;
      while (i < source.length) {
        const ch=advance();
        if (ch === '"') { closed=true; break; }
        if (ch === '\n' || ch === '\r') throw new VibeError(loc,'Unterminated string literal');
        if (ch === '\\') {
          const escapes:Record<string,string> = { 'n':'\n', 'r':'\r', 't':'\t', '\\':'\\', '"':'"' };
          const escaped=advance(); const decoded=escapes[escaped];
          if (decoded === undefined) throw new VibeError(loc,`Invalid string escape \\${escaped}`);
          text+=decoded;
        } else text+=ch;
      }
      if (!closed) throw new VibeError(loc,'Unterminated string literal');
      for (const point of text) { const code=point.codePointAt(0)!; if (code >= 0xD800 && code <= 0xDFFF) throw new VibeError(loc,'Invalid Unicode scalar in string'); }
      tokens.push({text,loc,kind:'string'}); continue;
    }
    if (/[A-Za-z_]/.test(c)) { let text = ''; while (i < source.length && /[A-Za-z0-9_]/.test(source[i] ?? '')) text += advance(); tokens.push({text,loc,kind:'id'}); continue; }
    if (/[0-9]/.test(c)) {
      let text=''; const digits=()=>{while(i<source.length && /[0-9]/.test(source[i] ?? ''))text+=advance();};
      digits();let fraction=false;
      if(source[i]==='.' && /[0-9]/.test(source[i+1] ?? '')) {fraction=true;text+=advance();digits();}
      if(source[i]==='e' || source[i]==='E') {
        fraction=true;text+=advance();if(source[i]==='+'||source[i]==='-')text+=advance();
        if(!/[0-9]/.test(source[i] ?? ''))throw new VibeError(loc,'Invalid f64 exponent');
        digits();
      }
      tokens.push({text,loc,kind:fraction?'f64':'int'});continue;
    }
    const pair = source.slice(i,i+2); if (['==','!=','<=','>=','&&','||'].includes(pair)) { advance(); advance(); tokens.push({text:pair,loc,kind:'symbol'}); continue; }
    if ('(){};,:.=+-*/%!<>'.includes(c)) { advance(); tokens.push({text:c,loc,kind:'symbol'}); continue; }
    throw new VibeError(loc, `Unexpected character ${JSON.stringify(c)}`);
  }
  tokens.push({text:'<EOF>',loc:{file,line,column},kind:'eof'}); return tokens;
}
class Parser {
  private i = 0;
  constructor(private readonly tokens: Token[]) {}
  private peek(offset = 0): Token { return this.tokens[this.i+offset] ?? this.tokens[this.tokens.length-1]!; }
  private take(): Token { return this.tokens[this.i++]!; }
  private match(text: string): boolean { if (this.peek().kind === 'string' || this.peek().text !== text) return false; this.take(); return true; }
  private expect(text: string): Token { const t=this.peek(); if (!this.match(text)) throw new VibeError(t.loc, `Expected '${text}', got '${t.text}'`); return t; }
  private id(): Token { const t=this.peek(); if (t.kind !== 'id' || keywords.has(t.text)) throw new VibeError(t.loc, `Expected identifier, got '${t.text}'`); return this.take(); }
  parse(): ModuleUnit { const imports: Import[]=[]; while (this.match('import')) { const token=this.peek(); if(token.kind!=='string') throw new VibeError(token.loc,'Expected import path string'); this.take(); if(!token.text || token.text.includes('\0')) throw new VibeError(token.loc,'Invalid import path'); this.expect(';'); imports.push({path:token.text,loc:token.loc}); } const functions: Fn[]=[],records:RecordDecl[]=[],enums:EnumDecl[]=[]; while (this.peek().kind !== 'eof') {
    if(this.peek().kind==='id'&&this.peek().text==='enum'){
      const loc=this.take().loc,name=this.id().text;this.expect('{');const variants:EnumDecl['variants']=[];
      while(!this.match('}')){
        const v=this.id();let payload:VibeType|undefined;
        if(this.match('(')){payload=this.type();this.expect(')');}
        this.expect(';');variants.push({name:v.text,payload,loc:v.loc});
      }
      enums.push({name,variants,loc});continue;
    }
    if(this.peek().kind==='id'&&this.peek().text==='struct'){
      const loc=this.take().loc,name=this.id().text;this.expect('{');const fields:Parameter[]=[];
      while(!this.match('}')){const field=this.id();this.expect(':');const type=this.type();this.expect(';');fields.push({name:field.text,type,loc:field.loc});}
      records.push({name,fields,loc});continue;
    }
    const loc=this.expect('fn').loc; const name=this.id().text; this.expect('('); const params: Parameter[]=[]; if ((this.peek().kind === 'string' || this.peek().text !== ')')) { do { const param=this.id(); this.expect(':'); params.push({name:param.text,type:this.type(),loc:param.loc}); } while (this.match(',')); } this.expect(')'); this.expect(':'); const result=this.type(); functions.push({name,params,result,body:this.block(),loc}); } return {imports,functions,...(records.length?{records}:{}),...(enums.length?{enums}:{})}; }
  private type(): VibeType { const t=this.peek(); if(t.kind!=='id')throw new VibeError(t.loc,`Expected type, got '${t.text}'`); this.take();
    if(t.text==='int'||t.text==='f64'||t.text==='bool'||t.text==='string'||t.text==='int_array'||t.text==='f64_array')return t.text;
    if(t.text==='map'&&this.match('<')){const name=this.id().text;this.expect('>');return recordMapType(name);}
    if(t.text==='vec'&&this.match('<')){const name=this.id().text;this.expect('>');return recordVectorType(name);}
    return recordType(t.text);
  }
  private block(): Stmt[] { this.expect('{'); const out: Stmt[]=[]; while ((this.peek().kind === 'string' || this.peek().text !== '}') && this.peek().kind !== 'eof') out.push(this.stmt()); this.expect('}'); return out; }
  // A legacy call 'match(x);' remains an ordinary expression statement.
  // Only a parenthesized scrutinee followed by an arm block selects match.
  private matchAhead():boolean {
    if(this.peek().kind!=='id'||this.peek().text!=='match'||this.peek(1).kind!=='symbol'||this.peek(1).text!=='(')return false;
    let depth=0;
    for(let i=1;this.peek(i).kind!=='eof';i++){
      const token=this.peek(i);if(token.kind!=='symbol')continue;
      if(token.text==='(')depth++;
      if(token.text===')'&&--depth===0)return this.peek(i+1).kind==='symbol'&&this.peek(i+1).text==='{';
    }
    return false;
  }
  private stmt(): Stmt { const t=this.peek();
    if (this.match('let')) { const name=this.id().text; this.expect('='); const value=this.expr(); this.expect(';'); return {kind:'let',name,value,loc:t.loc}; }
    if (this.match('return')) { const value=this.expr(); this.expect(';'); return {kind:'return',value,loc:t.loc}; }
    if(this.matchAhead()){
      this.take();this.expect('(');const value=this.expr();this.expect(')');this.expect('{');const arms:MatchArm[]=[];
      while(!this.match('}')){
        const t=this.id();this.expect('.');const variant=this.id();this.expect('(');
        const binding=this.peek().kind==='symbol'&&this.peek().text===')'?undefined:this.id().text;
        this.expect(')');arms.push({enumName:t.text,variant:variant.text,binding,body:this.block(),loc:t.loc});
      }
      return {kind:'match',value,arms,loc:t.loc};
    }
    if (this.match('if')) { this.expect('('); const condition=this.expr(); this.expect(')'); const yes=this.block(); const no=this.match('else') ? this.block() : []; return {kind:'if',condition,yes,no,loc:t.loc}; }
    if (this.match('while')) { this.expect('('); const condition=this.expr(); this.expect(')'); return {kind:'while',condition,body:this.block(),loc:t.loc}; }
    if (t.kind === 'id' && !keywords.has(t.text) && this.peek(1).text === '=') { const name=this.take().text; this.take(); const value=this.expr(); this.expect(';'); return {kind:'assign',name,value,loc:t.loc}; }
    const value=this.expr(); this.expect(';'); return {kind:'expr',value,loc:t.loc};
  }
  private expr(min=0): Expr { let left=this.unary(); const precedence: Record<string,number>={'||':1,'&&':2,'==':3,'!=':3,'<':4,'<=':4,'>':4,'>=':4,'+':5,'-':5,'*':6,'/':6,'%':6}; while (this.peek().kind !== 'string' && (precedence[this.peek().text] ?? 0) > min) { const op=this.take(); const right=this.expr(precedence[op.text]!); left={kind:'binary',op:op.text,left,right,loc:op.loc}; } return left; }
  private unary(): Expr { const t=this.peek(); if (this.match('!') || this.match('-')) return {kind:'unary',op:t.text,value:this.unary(),loc:t.loc};
    let value=this.primary();
    while(this.match('.')){
      const field=this.id();
      if(value.kind==='var'&&this.match('(')){
        const args:Expr[]=[];if(this.peek().kind==='string'||this.peek().text!==')'){do{args.push(this.expr());}while(this.match(','));}
        this.expect(')');value={kind:'variant',enumName:value.name,variant:field.text,args,loc:field.loc};
      }else value={kind:'field',target:value,name:field.text,loc:field.loc};
    }
    return value;
  }
  private primary():Expr { const t=this.peek(); if (this.match('(')) { const e=this.expr(); this.expect(')'); return e; } if (t.kind === 'string') { this.take(); return {kind:'literal',value:t.text,loc:t.loc}; } if(t.kind==='f64'){this.take();const value=Number(t.text);if(!Number.isFinite(value))throw new VibeError(t.loc,'f64 literal out of range');return {kind:'literal',literalType:'f64',value,loc:t.loc};} if (t.kind === 'int') { this.take(); const value=Number(t.text); if (!Number.isSafeInteger(value)) throw new VibeError(t.loc,'Integer literal out of range'); return {kind:'literal',value,loc:t.loc}; } if (this.match('true')) return {kind:'literal',value:true,loc:t.loc}; if (this.match('false')) return {kind:'literal',value:false,loc:t.loc}; let name=this.id().text;
    if(this.peek().text===':'&&this.peek(1).text===':'){
      this.take();this.take();const member=this.id();name+='::'+member.text;
      if((name==='vec::new'||name==='map::new')&&this.match('<')){name+='<'+this.id().text+'>';this.expect('>');}
      if(this.peek().kind!=='symbol'||this.peek().text!=='(')throw new VibeError(member.loc,'Expected a qualified function call');
    }
    if (!this.match('(')) return {kind:'var',name,loc:t.loc}; const args: Expr[]=[]; if ((this.peek().kind === 'string' || this.peek().text !== ')')) { do { args.push(this.expr()); } while (this.match(',')); } this.expect(')'); return {kind:'call',name,args,loc:t.loc}; }
}
export type Import = {path:string;loc:Location};
export type ModuleUnit = {imports:Import[];functions:Fn[];records?:RecordDecl[];enums?:EnumDecl[]};
export function parseModule(source:string,file='<input>'):ModuleUnit {return new Parser(lex(source,file)).parse();}
// The parser knows nominal names before their declaration may be imported.
// Resolve enum names once after loading the full program; legacy record
// encoding is retained to keep previous IR and WASM metadata unchanged.
function resolveEnumTypes(program:Program):void {
  const names=new Set((program.enums??[]).map(e=>e.name));
  const resolve=(t:VibeType):VibeType=>isRecordType(t)&&names.has(displayType(t))?enumType(displayType(t)):t;
  for(const f of program.functions){f.result=resolve(f.result);for(const p of f.params)p.type=resolve(p.type);}
  for(const d of program.records??[])for(const field of d.fields)field.type=resolve(field.type);
  for(const e of program.enums??[])for(const v of e.variants)if(v.payload!==undefined)v.payload=resolve(v.payload);
}
export function compile(source: string, file = '<input>'): Program { const unit=parseModule(source,file); if(unit.imports.length) throw new VibeError(unit.imports[0]!.loc,'Imports require a project loader'); const program={functions:unit.functions,...(unit.records?{records:unit.records}:{}),...(unit.enums?{enums:unit.enums}:{})}; resolveEnumTypes(program);check(program,standardSignatures,{file,line:1,column:1}); return program; }
// Resolution and reading are injected so compilation does not depend on a filesystem.
export function compileProject(entry:string,load:(file:string)=>string,resolve:(from:string,path:string)=>string):Program {
  const visiting=new Set<string>(),visited=new Set<string>(),functions:Fn[]=[],records:RecordDecl[]=[],enums:EnumDecl[]=[];
  function visit(file:string,via?:Location):void {
    if(visiting.has(file)) throw new VibeError(via??{file,line:1,column:1},`Circular import '${file}'`,'MK_IMPORT');
    if(visited.has(file))return;
    let source:string;try{source=load(file);}catch(error:unknown){if(!via)throw error;throw new VibeError(via,`Cannot read import '${file}': ${error instanceof Error?error.message:String(error)}`,'MK_IMPORT');}
    visiting.add(file);const unit=parseModule(source,file);
    for(const dependency of unit.imports)visit(resolve(file,dependency.path),dependency.loc);
    functions.push(...unit.functions);records.push(...(unit.records??[]));enums.push(...(unit.enums??[]));visiting.delete(file);visited.add(file);
  }
  visit(entry);const program={functions,...(records.length?{records}:{}),...(enums.length?{enums}:{})};resolveEnumTypes(program);check(program,standardSignatures,{file:entry,line:1,column:1});return program;
}
