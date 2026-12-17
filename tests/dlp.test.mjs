import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  tcknValid, ibanValid, luhnValid, scanText, normalizeDlpRules,
} from '../server/lib/dlp.js';

test('TCKN doğrulaması: geçerli örnek true, değiştirilmiş hane false', () => {
  assert.equal(tcknValid('10000000146'), true);
  assert.equal(tcknValid('10000000147'), false);
  assert.equal(tcknValid('00000000146'), false);
  assert.equal(tcknValid('12345'), false);
});

test('IBAN doğrulaması (mod 97): TR örnek IBAN true, bozuk IBAN false', () => {
  assert.equal(ibanValid('TR330006100519786457841326'), true);
  assert.equal(ibanValid('TR33 0006 1005 1978 6457 8413 26'), true);
  assert.equal(ibanValid('TR330006100519786457841327'), false);
});

test('Luhn: geçerli kart true, tek hane değişimi false', () => {
  assert.equal(luhnValid('4111111111111111'), true);
  assert.equal(luhnValid('4111111111111112'), false);
  assert.equal(luhnValid('1234'), false);
});

test('scanText: TCKN, kart, IBAN, e-posta, telefon ve zararlı bağlantıyı bulur; ham değer döndürmez', () => {
  const text = [
    'TCKN: 10000000146',
    'Kart 4111 1111 1111 1111',
    'IBAN TR330006100519786457841326',
    'E-posta: ali@example.com',
    'Telefon: 0532 123 45 67',
    'Link: http://bit.ly/odeme-takip',
    'Acil: http://185.10.20.30/giris',
    'Yatırım: https://xn--bank-uygulama.top/',
  ].join('\n');
  const risk = scanText(text, { enabled: true, keywords: [] });
  const types = risk.findings.map((f) => f.type);
  for (const expected of ['tckn', 'credit_card', 'iban', 'email', 'phone', 'phishing_url']) {
    assert.ok(types.includes(expected), `${expected} bulunmalı`);
  }
  assert.equal(risk.level, 'high');
  assert.ok(risk.score >= 60 && risk.score <= 100);
  const serialized = JSON.stringify(risk);
  for (const raw of ['10000000146', '4111 1111 1111 1111', 'TR330006100519786457841326', 'bit.ly', '185.10.20.30']) {
    assert.ok(!serialized.includes(raw), `ham değer risk nesnesinde olmamalı: ${raw}`);
  }
  const phishing = risk.findings.find((f) => f.type === 'phishing_url');
  assert.ok(phishing.reasons.includes('shortener'));
  assert.ok(phishing.reasons.includes('ip_host'));
  assert.ok(phishing.reasons.includes('punycode'));
  assert.ok(phishing.reasons.includes('risky_tld'));
});

test('scanText: temiz metin none döner; kurallar kapalıysa tarama yapılmaz', () => {
  assert.deepEqual(scanText('merhaba, yarın görüşürüz', { enabled: true, keywords: [] }), {
    level: 'none', score: 0, findings: [],
  });
  const off = scanText('TCKN 10000000146', { enabled: false, keywords: ['gizli'] });
  assert.equal(off.level, 'none');
  assert.equal(off.score, 0);
});

test('scanText: anahtar kelime Türkçe büyük/küçük harf duyarsız eşleşir', () => {
  const rules = normalizeDlpRules({ enabled: true, keywords: [' gizli proje ', 'gizli proje', 'x'] });
  assert.deepEqual(rules.keywords, ['gizli proje'], 'kısa ve tekrar eden kelimeler ayıklanır');
  const risk = scanText('GİZLİ PROJE hakkında not', rules);
  assert.equal(risk.level, 'medium');
  assert.equal(risk.findings[0].type, 'keyword');
});

test('scanText: normal alan adı ve e-posta adresi sahte pozitif üretmez', () => {
  const risk = scanText('Rapor: https://example.com/rapor ve destek@example.com', { enabled: true, keywords: [] });
  assert.equal(risk.findings.some((f) => f.type === 'phishing_url'), false);
  assert.equal(risk.level, 'low');
});

test('normalizeDlpRules: geçersiz mod ve boş kurallar güvenli varsayılana düşer', () => {
  const rules = normalizeDlpRules({ enabled: true, mode: 'bogus', keywords: [1, null, 'ab'] }, { enabled: false, mode: 'monitor', keywords: [] });
  assert.equal(rules.mode, 'monitor');
  assert.deepEqual(rules.keywords, ['ab']);
  assert.equal(normalizeDlpRules(null).enabled, true);
});
