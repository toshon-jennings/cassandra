import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  isIcaoAirlineDesignator,
  readStringQueryParam,
  sparqlStringLiteral,
  wikidataEntityRef,
} = require('../../intel/sparql-security.js');

describe('SPARQL query safety', () => {
  it('keeps query syntax inside a quoted literal', () => {
    const literal = sparqlStringLiteral('A" . } UNION { ?s ?p ?o } #\\\nB');

    expect(literal.startsWith('"')).toBe(true);
    expect(literal.endsWith('"')).toBe(true);
    expect(literal).toContain('\\"');
    expect(literal).toContain('\\\\');
    expect(literal).toContain('\\n');
    expect(literal.slice(1, -1)).not.toContain('\n');
  });

  it('preserves legitimate international names and punctuation', () => {
    expect(sparqlStringLiteral("Côte d'Ivoire – Maersk.Line"))
      .toBe('"Côte d\'Ivoire – Maersk.Line"');
  });

  it('keeps SPARQL codepoint-looking input literal', () => {
    expect(sparqlStringLiteral('\\u0022')).toBe('"\\\\u0022"');
  });

  it('rejects unsupported control characters', () => {
    expect(() => sparqlStringLiteral('unsafe\u0000value')).toThrow(/control characters/);
  });

  it('accepts only canonical Wikidata QIDs', () => {
    expect(wikidataEntityRef('Q42')).toBe('wd:Q42');
    for (const invalid of ['Q0', 'q42', 'Q42 UNION', 'company_42']) {
      expect(() => wikidataEntityRef(invalid)).toThrow(/Invalid Wikidata entity ID/);
    }
  });
});

describe('intel request validation', () => {
  it('normalizes a single string without deleting valid characters', () => {
    expect(readStringQueryParam('  Société Générale  ', { name: 'id', minLength: 2 }))
      .toBe('Société Générale');
  });

  it('rejects repeated or structured query parameters', () => {
    for (const invalid of [['one', 'two'], { nested: 'value' }]) {
      expect(() => readStringQueryParam(invalid, { name: 'id', minLength: 2 }))
        .toThrow(/single string/);
    }
  });

  it('rejects request control characters and enforces bounds', () => {
    expect(() => readStringQueryParam('line\nbreak', { name: 'id', minLength: 2 }))
      .toThrow(/control characters/);
    expect(() => readStringQueryParam('x', { name: 'id', minLength: 2 }))
      .toThrow(/2-200 characters/);
  });

  it('accepts only three-letter ICAO airline designators', () => {
    expect(isIcaoAirlineDesignator('TRK')).toBe(true);
    expect(isIcaoAirlineDesignator('TK')).toBe(false);
    expect(isIcaoAirlineDesignator('TRK-')).toBe(false);
  });
});
