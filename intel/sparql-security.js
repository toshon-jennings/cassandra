'use strict';

const SPARQL_ESCAPE_SEQUENCES = {
  '\\': '\\\\',
  '"': '\\"',
  '\t': '\\t',
  '\n': '\\n',
  '\r': '\\r',
  '\b': '\\b',
  '\f': '\\f',
};

const UNSUPPORTED_CONTROL_CHARACTERS = /[\u0000-\u0007\u000B\u000E-\u001F\u007F]/u;
const QUERY_CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/u;
const WIKIDATA_QID = /^Q[1-9]\d*$/;
const ICAO_AIRLINE_DESIGNATOR = /^[A-Z]{3}$/;

function sparqlStringLiteral(value) {
  if (typeof value !== 'string') throw new TypeError('SPARQL literal must be a string');
  if (UNSUPPORTED_CONTROL_CHARACTERS.test(value)) {
    throw new TypeError('SPARQL literal contains unsupported control characters');
  }

  const escaped = value.replace(/[\\"\t\n\r\b\f]/g, (character) => SPARQL_ESCAPE_SEQUENCES[character]);
  return `"${escaped}"`;
}

function wikidataEntityRef(qid) {
  if (typeof qid !== 'string' || !WIKIDATA_QID.test(qid)) {
    throw new TypeError('Invalid Wikidata entity ID');
  }
  return `wd:${qid}`;
}

function readStringQueryParam(value, { name, minLength = 0, maxLength = 200, optional = false }) {
  if (value === undefined || value === null) {
    if (optional) return undefined;
    throw new TypeError(`${name} must be a single string`);
  }
  if (typeof value !== 'string') {
    throw new TypeError(`${name} must be a single string`);
  }

  const normalized = value.normalize('NFC').trim();
  if (optional && normalized.length === 0) return undefined;
  if (normalized.length < minLength || normalized.length > maxLength) {
    throw new RangeError(`${name} must be ${minLength}-${maxLength} characters`);
  }
  if (QUERY_CONTROL_CHARACTERS.test(normalized)) {
    throw new TypeError(`${name} contains control characters`);
  }
  return normalized;
}

function isIcaoAirlineDesignator(value) {
  return typeof value === 'string' && ICAO_AIRLINE_DESIGNATOR.test(value);
}

module.exports = {
  isIcaoAirlineDesignator,
  readStringQueryParam,
  sparqlStringLiteral,
  wikidataEntityRef,
};
