import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFolder,
  assignSetToFolder,
  removeSetFromFolder,
  deleteFolder,
  exportToAnkiTSV,
  exportToCSV,
  exportToJSON,
  importFromJSON,
  formatSetTitleForCSV,
  exportFolderToCSV,
} from '../src/services/exportFolderEngine.js';

test('TDD: Folder management functions create, assign, remove, and delete folders', () => {
  const folders = [];

  // 1. Create folder
  const updated1 = createFolder(folders, {
    name: 'IELTS 8.0+',
    description: 'Từ vựng trọng điểm',
    color: '#4255ff',
  });
  assert.equal(updated1.length, 1);
  const folder = updated1[0];
  assert.equal(folder.name, 'IELTS 8.0+');
  assert.equal(folder.color, '#4255ff');
  assert.deepEqual(folder.setIds, []);
  assert.ok(folder.id.startsWith('folder-'));

  // 2. Assign sets to folder
  const updated2 = assignSetToFolder(updated1, folder.id, 'set-1');
  const updated3 = assignSetToFolder(updated2, folder.id, 'set-2');
  // Duplicate check: adding set-1 again should not duplicate
  const updated4 = assignSetToFolder(updated3, folder.id, 'set-1');
  const assignedFolder = updated4.find((f) => f.id === folder.id);
  assert.deepEqual(assignedFolder.setIds, ['set-1', 'set-2']);

  // 3. Remove set from folder
  const updated5 = removeSetFromFolder(updated4, folder.id, 'set-1');
  const removedFolder = updated5.find((f) => f.id === folder.id);
  assert.deepEqual(removedFolder.setIds, ['set-2']);

  // 4. Delete folder
  const updated6 = deleteFolder(updated5, folder.id);
  assert.equal(updated6.length, 0);
});

test('TDD: exportToAnkiTSV produces valid Anki tab-delimited format with rich HTML', () => {
  const sampleSet = {
    id: 's1',
    title: 'BT18',
    cards: [
      {
        id: 'c1',
        term: 'adapt (v)',
        ipa: '/əˈdæpt/',
        definition: 'chuyển thể',
        example: 'This movie was adapted from a novel.',
        imageUrl: 'https://example.com/adapt.jpg',
      },
      {
        id: 'c2',
        term: 'amusement (n)',
        ipa: '/əmˈjuzmənt/',
        definition: 'sự giải trí',
        example: '',
        imageUrl: null,
      },
    ],
  };

  const tsv = exportToAnkiTSV(sampleSet);
  assert.ok(typeof tsv === 'string');

  const rows = tsv.trim().split('\n');
  assert.equal(rows.length, 2, 'Must have 2 rows for 2 cards');

  // Card 1 check
  const [front1, back1] = rows[0].split('\t');
  assert.ok(front1.includes('adapt (v)'));
  assert.ok(front1.includes('/əˈdæpt/'));
  assert.ok(front1.includes('<img src="https://example.com/adapt.jpg"'));
  assert.ok(back1.includes('chuyển thể'));
  assert.ok(back1.includes('<i>This movie was adapted from a novel.</i>'));

  // Card 2 check (no image, no example)
  const [front2, back2] = rows[1].split('\t');
  assert.ok(front2.includes('amusement (n)'));
  assert.ok(!front2.includes('<img src='));
  assert.equal(back2, 'sự giải trí');
});

test('TDD: exportToCSV formats CSV with RFC 4180 quote escaping for commas and newlines', () => {
  const sampleSet = {
    id: 's1',
    title: 'Comma Set',
    cards: [
      {
        id: 'c1',
        term: 'lead-in, introductory',
        ipa: '/lɛd ɪn/',
        definition: 'lời mở đầu, giới thiệu',
        example: 'The "teacher" gave a lead-in.',
        example_vi: 'Giáo viên mở đầu.',
        imageUrl: '',
      },
    ],
  };

  const csv = exportToCSV(sampleSet);
  const lines = csv.trim().split('\n');

  // Header line
  assert.equal(lines[0], '"Term","IPA","Definition","Example","Example_VI","ImageURL"');

  // Row line: values with comma or quotes must be double-quoted
  const row = lines.slice(1).join('\n');
  assert.ok(row.includes('"lead-in, introductory"'), 'Commas must be enclosed in quotes');
  assert.ok(row.includes('"The ""teacher"" gave a lead-in."'), 'Inner quotes must be escaped to double quotes');
});

test('TDD: exportToJSON and importFromJSON perform safe round-trip serialization and validation', () => {
  const sets = [{ id: 's1', title: 'Vocab', cards: [{ id: 'c1', term: 'cat', definition: 'mèo' }] }];
  const folders = [{ id: 'f1', name: 'General', setIds: ['s1'] }];
  const settings = { speechVoice: 'en-US-JennyNeural' };

  // Export
  const jsonStr = exportToJSON(sets, folders, settings);
  assert.ok(typeof jsonStr === 'string');

  // Import valid JSON
  const imported = importFromJSON(jsonStr);
  assert.equal(imported.version, '1.0');
  assert.deepEqual(imported.sets, sets);
  assert.deepEqual(imported.folders, folders);
  assert.deepEqual(imported.settings, settings);

  // Reject malformed JSON
  assert.throws(() => importFromJSON('invalid json string'), /JSON không hợp lệ/);

  // Reject missing sets array
  assert.throws(() => importFromJSON('{"version": "1.0"}'), /Cấu trúc bản sao lưu không hợp lệ/);
});

test('TDD: formatSetTitleForCSV handles spaces and ensures .csv extension without duplication', () => {
  assert.equal(formatSetTitleForCSV('Buổi 1'), 'Buổi_1.csv');
  assert.equal(formatSetTitleForCSV('  Buổi   2  '), 'Buổi_2.csv');
  assert.equal(formatSetTitleForCSV('Lesson_1.csv'), 'Lesson_1.csv');
  assert.equal(formatSetTitleForCSV(''), 'deck.csv');
});

test('TDD: exportFolderToCSV formats multi-set folder into RFC 4180 CSV with set title column', () => {
  const sets = [
    {
      id: 'set-1',
      title: 'Buổi 1',
      cards: [
        {
          id: 'c1',
          term: 'electroreception (n)',
          ipa: '/electroreception/',
          definition: 'thụ cảm điện từ',
          example: '',
          example_vi: '',
        },
        {
          id: 'c2',
          term: 'phenomenon (n)',
          ipa: '/fəˈnɑməˌnɑn/',
          definition: 'hiện tượng',
          example: 'Natural phenomenon',
          example_vi: 'Hiện tượng tự nhiên',
        },
      ],
    },
    {
      id: 'set-2',
      title: 'Buổi 2',
      cards: [
        {
          id: 'c3',
          term: 'aquatic (adj)',
          ipa: '/əkˈwɑtɪk/',
          definition: 'dưới nước',
          example: '',
          example_vi: '',
        },
      ],
    },
  ];

  const folder = {
    id: 'f1',
    name: 'Khóa Học Căn Bản',
    setIds: ['set-1', 'set-2'],
  };

  const csv = exportFolderToCSV(folder, sets);
  const lines = csv.trim().split('\n');

  // Header line
  assert.equal(lines[0], '"Term","IPA","Definition","Example","Example_VI","Set"');

  // Row 1 from Buổi 1
  assert.equal(lines[1], '"electroreception (n)","/electroreception/","thụ cảm điện từ","","","Buổi_1.csv"');
  // Row 2 from Buổi 1
  assert.equal(lines[2], '"phenomenon (n)","/fəˈnɑməˌnɑn/","hiện tượng","Natural phenomenon","Hiện tượng tự nhiên","Buổi_1.csv"');
  // Row 3 from Buổi 2
  assert.equal(lines[3], '"aquatic (adj)","/əkˈwɑtɪk/","dưới nước","","","Buổi_2.csv"');
});

test('TDD: exportFolderToCSV returns header only when folder or sets are empty', () => {
  assert.equal(exportFolderToCSV(null, []).trim(), '"Term","IPA","Definition","Example","Example_VI","Set"');
  assert.equal(exportFolderToCSV({ id: 'f1', setIds: [] }, []).trim(), '"Term","IPA","Definition","Example","Example_VI","Set"');
});

