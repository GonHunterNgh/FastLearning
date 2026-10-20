import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSetsData } from '../src/services/storage.js';

test('TDD sanitizeSetsData: recovers Sheet title from description and removes [quizlet:...]', () => {
  const sets = [
    {
      id: 'set-1',
      title: 'Cam 16 Test 1 [quizlet:123456]',
      description: 'Ngày: 20/10 • Buổi 1 • Quizlet: https://quizlet.com/123456',
      cards: [
        { id: 'c-1', term: 'abandon (v)', ipa: '/əˈbændən/', definition: 'từ bỏ' }
      ]
    },
    {
      id: 'set-2',
      title: '[quizlet:9999] Animal Farm Vocabulary',
      description: 'Nhập từ Quizlet: https://quizlet.com/9999',
      cards: [
        { id: 'c-2', term: 'rebellion (n)', ipa: '/rɪˈbel.jən/', definition: 'cuộc nổi dậy' }
      ]
    }
  ];

  const { sanitized, hasModifications } = sanitizeSetsData(sets);
  assert.equal(hasModifications, true);
  assert.equal(sanitized[0].title, 'Buổi 1');
  assert.equal(sanitized[1].title, 'Animal Farm Vocabulary');
});

test('TDD sanitizeSetsData: extracts bracketed inline IPA from card.term and keeps POS badge', () => {
  const sets = [
    {
      id: 'set-1',
      title: 'Buổi 2',
      cards: [
        {
          id: 'c-1',
          term: 'phenomenon [fəˈnɑməˌnɑn] (n)',
          ipa: '',
          definition: 'hiện tượng',
          example: 'Glaciers are an interesting natural phenomenon.'
        },
        {
          id: 'c-2',
          term: 'aquatic [əkˈwɑtɪk] (adj)',
          ipa: '/generic_ipa/',
          definition: 'thuộc về nước'
        }
      ]
    }
  ];

  const { sanitized, hasModifications } = sanitizeSetsData(sets);
  assert.equal(hasModifications, true);

  const card1 = sanitized[0].cards[0];
  assert.equal(card1.term, 'phenomenon (n)');
  assert.equal(card1.ipa, '/fəˈnɑməˌnɑn/');
  assert.equal(card1.example, 'Glaciers are an interesting natural phenomenon.');

  const card2 = sanitized[0].cards[1];
  assert.equal(card2.term, 'aquatic (adj)');
  assert.equal(card2.ipa, '/əkˈwɑtɪk/');
});

test('TDD sanitizeSetsData: unsticks leaked example sentences from card.ipa', () => {
  const sets = [
    {
      id: 'set-1',
      title: 'Buổi 3',
      cards: [
        {
          id: 'c-1',
          term: 'adapt (v)',
          ipa: '/əˈdæpt/\nThis movie was adapted from a famous novel.',
          definition: 'thích nghi, phóng tác',
          example: ''
        },
        {
          id: 'c-2',
          term: 'fortune (n)',
          ipa: '/ˈfɔrʧən/ He made a fortune from his business.',
          definition: 'gia tài, vận may',
          example: ''
        }
      ]
    }
  ];

  const { sanitized, hasModifications } = sanitizeSetsData(sets);
  assert.equal(hasModifications, true);

  const card1 = sanitized[0].cards[0];
  assert.equal(card1.ipa, '/əˈdæpt/');
  assert.equal(card1.example, 'This movie was adapted from a famous novel.');

  const card2 = sanitized[0].cards[1];
  assert.equal(card2.ipa, '/ˈfɔrʧən/');
  assert.equal(card2.example, 'He made a fortune from his business.');
});

test('TDD sanitizeSetsData: separates multiline term and salvages example', () => {
  const sets = [
    {
      id: 'set-1',
      title: 'Buổi 4',
      cards: [
        {
          id: 'c-1',
          term: 'balance (n)\nI checked my bank balance online.',
          ipa: '/ˈbæləns/',
          definition: 'số dư',
          example: ''
        }
      ]
    }
  ];

  const { sanitized, hasModifications } = sanitizeSetsData(sets);
  assert.equal(hasModifications, true);

  const card1 = sanitized[0].cards[0];
  assert.equal(card1.term, 'balance (n)');
  assert.equal(card1.ipa, '/ˈbæləns/');
  assert.equal(card1.example, 'I checked my bank balance online.');
});

test('TDD sanitizeSetsData: returns hasModifications false for already clean sets', () => {
  const sets = [
    {
      id: 'set-clean',
      title: 'Buổi 5',
      cards: [
        {
          id: 'c-clean',
          term: 'success (n)',
          ipa: '/səkˈses/',
          definition: 'sự thành công',
          example: 'Hard work leads to success.'
        }
      ]
    }
  ];

  const { sanitized, hasModifications } = sanitizeSetsData(sets);
  assert.equal(hasModifications, false);
  assert.equal(sanitized[0].title, 'Buổi 5');
  assert.equal(sanitized[0].cards[0].term, 'success (n)');
});
