function normalizeDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (digits) => '^' + digits.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (digit) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(digit))))
    .replace(/[٬،]/g, '')
    .replace(/٫/g, '.')
    .replace(/π/g, 'pi')
    .replace(/τ/g, 'tau')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/([0-9.]+)°/g, '($1*pi/180)')
    .replace(/([0-9.]+)[eE]([+-]?\d+)/g, '($1*10^$2)')
    .replace(/[×·]/g, '*')
    .replace(/[÷⁄]/g, '/')
    .replace(/[−–—]/g, '-')
}

export function evaluateExpression(input: string): number | null {
  const source = normalizeDigits(input.trim()).replace(/\s+/g, '').replace(/=$/, '');
  if (!source || source.length > 160) return null;
  if (!/^[0-9.ea-zA-Z()+\-*/%^!,]+$/i.test(source)) return null;
  const tokens = source.match(/\d+(?:\.\d+)?(?:e[+\-]?\d+)?|[a-zA-Z]+|[()+\-*/%^!,]/gi);
  if (!tokens || tokens.join('') !== source) return null;
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];
  const functions: Record<string, (...args: number[]) => number> = {
    abs: Math.abs, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh,
    tanh: Math.tanh, ln: Math.log, log: Math.log10, log10: Math.log10,
    exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round,
    min: Math.min, max: Math.max, pow: Math.pow,
  };

  function primary(): number {
    const token = take();
    if (token === '(') {
      const value = expression();
      if (take() !== ')') throw new Error('parenthesis');
      return value;
    }
    if (token === undefined) throw new Error('value');
    if (/^\d+(?:\.\d+)?(?:e[+\-]?\d+)?$/i.test(token)) return Number(token);
    if (/^[a-zA-Z]+$/.test(token)) {
      const name = token.toLowerCase();
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      if (name === 'tau') return Math.PI * 2;
      const fn = functions[name];
      if (!fn || take() !== '(') throw new Error('function');
      const args: number[] = [];
      if (peek() !== ')') {
        args.push(expression());
        while (peek() === ',') { take(); args.push(expression()); }
      }
      if (take() !== ')') throw new Error('function-parenthesis');
      if ((name === 'min' || name === 'max') ? args.length < 1 : name === 'pow' ? args.length !== 2 : args.length !== 1) throw new Error('arguments');
      return fn(...args);
    }
    throw new Error('number');
  }

  function unary(): number {
    if (peek() === '+') { take(); return unary(); }
    if (peek() === '-') { take(); return -unary(); }
    return primary();
  }

  function power(): number {
    let value = unary();
    if (peek() === '^') { take(); value **= power(); }
    while (peek() === '!') {
      take();
      if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error('factorial');
      let result = 1;
      for (let i = 2; i <= value; i += 1) result *= i;
      value = result;
    }
    return value;
  }

  function startsPrimary(token: string | undefined) {
    return token === '(' || (token !== undefined && (/^\d/.test(token) || /^[a-zA-Z]+$/.test(token)));
  }

  function term(): number {
    let value = power();
    while (true) {
      const token = peek();
      if (token === '*' || token === '/' || token === '%') {
        const operator = take(); const right = power();
        if (operator === '*') value *= right;
        else if (operator === '/') value /= right;
        else value %= right;
      } else if (startsPrimary(token)) {
        value *= power();
      } else break;
    }
    return value;
  }

  function expression(): number {
    let value = term();
    while (peek() === '+' || peek() === '-') {
      const operator = take(); const right = term();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  try {
    const result = expression();
    if (cursor !== tokens.length || !Number.isFinite(result)) return null;
    return Number(result.toPrecision(12));
  } catch {
    return null;
  }
}

export function formatCalculationResult(value: number) {
  return new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 8 }).format(value);
}

export function findCalculationInText(value: string) {
  const lines = value.split('\n').map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const candidate = lines[index].replace(/\s*=[^=]*$/, '').trim();
    if (/[0-9۰-۹٠-٩]/.test(candidate) && /[+*/×÷^%-]/.test(candidate)) {
      const result = evaluateExpression(candidate);
      if (result !== null) return { expression: candidate, result };
    }
  }
  return null;
}
