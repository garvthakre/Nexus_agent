import { PrismaClient } from '@prisma/client';

// Code points in 0x80..0x9F mapped by Windows-1252 (all others 0x80..0x9F are invalid in WIN1252)
const WIN1252_EXTRA_CODEPOINTS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const NON_WIN1252_REPLACEMENTS: Record<number, string> = {
  0x0000: '',     // NUL byte
  0x200b: '',     // Zero-width space
  0x200c: '',     // Zero-width non-joiner
  0x200d: '',     // Zero-width joiner
  0xfeff: '',     // BOM / zero-width no-break space
  0x2010: '-',    // Hyphen
  0x2011: '-',    // Non-breaking hyphen (0xe2 0x80 0x91)
  0x2012: '-',    // Figure dash
  0x2015: '-',    // Horizontal bar
  0x2212: '-',    // Minus sign
  0x202f: ' ',    // Narrow no-break space
  0x2002: ' ',    // En space
  0x2003: ' ',    // Em space
  0x2009: ' ',    // Thin space
  0x200a: ' ',    // Hair space
  0x205f: ' ',    // Medium mathematical space
  0x3000: ' ',    // Ideographic space
  0x2192: '->',   // Right arrow
  0x2190: '<-',   // Left arrow
  0x2194: '<->',  // Left right arrow
  0x2713: '[ok]', // Check mark
  0x2714: '[ok]', // Heavy check mark
  0x2717: '[x]',  // Ballot X
  0x2718: '[x]',  // Heavy ballot X
  0x2605: '*',    // Black star
  0x25cf: '*',    // Black circle
  0x25b8: '>',    // Small right triangle
};

function isWin1252CodePoint(cp: number): boolean {
  if (cp >= 0x0001 && cp <= 0x007f) return true;
  if (cp >= 0x00a0 && cp <= 0x00ff) return true;
  return WIN1252_EXTRA_CODEPOINTS.has(cp);
}

/**
 * Sanitize strings so they never fail PostgreSQL WIN1252 encoding checks (error 22P05).
 */
export function sanitizeStringForPostgres(input: string): string {
  let changed = false;
  let out = '';

  for (const ch of input) {
    const cp = ch.codePointAt(0)!;
    if (isWin1252CodePoint(cp)) {
      out += ch;
      continue;
    }
    changed = true;
    if (cp in NON_WIN1252_REPLACEMENTS) {
      out += NON_WIN1252_REPLACEMENTS[cp];
    }
  }

  return changed ? out : input;
}

export function sanitizeForPostgres<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeStringForPostgres(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitizeForPostgres(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      sanitized[k] = sanitizeForPostgres(v);
    }
    return sanitized as T;
  }
  return value;
}

const WRITE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
]);

const basePrisma = new PrismaClient();

export const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ operation, args, query }) {
        if (WRITE_OPERATIONS.has(operation) && args && typeof args === 'object') {
          const a = args as Record<string, unknown>;
          if ('data' in a) a.data = sanitizeForPostgres(a.data);
          if ('create' in a) a.create = sanitizeForPostgres(a.create);
          if ('update' in a) a.update = sanitizeForPostgres(a.update);
        }
        return query(args);
      },
    },
  },
});

