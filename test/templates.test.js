import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDocument, renderPlainTemplate } from '../src/templates.js';

test('renders tokens split across styled Docs runs and preserves color and emphasis', () => {
  const document = {
    body: {
      content: [{
        paragraph: {
          paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
          elements: [
            { textRun: { content: 'Hello {{na', textStyle: { bold: true, foregroundColor: { color: { rgbColor: { red: 1 } } } } } },
            { textRun: { content: 'me}} & welcome\n', textStyle: { italic: true } } },
          ],
        },
      }],
    },
  };
  const result = renderDocument(document, { name: '<Ada>' });
  assert.match(result.html, /<strong>/);
  assert.match(result.html, /color: rgb\(255, 0, 0\)/);
  assert.match(result.html, /&lt;Ada&gt;/);
  assert.doesNotMatch(result.html, /{{na/);
  assert.deepEqual(result.unknownTokens, []);
});

test('leaves unknown tokens unchanged and reports them', () => {
  const document = {
    body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Hi {{unknown}}\n' } }] } }] },
  };
  const result = renderDocument(document, {});
  assert.match(result.html, /{{unknown}}/);
  assert.deepEqual(result.unknownTokens, ['unknown']);
});

test('replaces configured literal placeholders without consuming other bracketed labels', () => {
  const document = {
    body: { content: [{ paragraph: { elements: [
      { textRun: { content: 'Thân gửi [TÊ', textStyle: { italic: true } } },
      { textRun: { content: 'N], [MENTOR]\n', textStyle: { bold: true } } },
    ] } }] },
  };
  const result = renderDocument(document, {}, { replacements: { '[TÊN]': '<An>' } });
  assert.match(result.html, /&lt;An&gt;/);
  assert.match(result.html, /\[MENTOR\]/);
  assert.doesNotMatch(result.html, /\[TÊN\]/);
  assert.deepEqual(result.unknownTokens, []);
});

test('renders the recipient name bold in the first Vietnamese greeting', () => {
  const document = {
    body: {
      content: [{
        paragraph: {
          elements: [{
            textRun: {
              content: 'Thân gửi bạn {{name}},\n',
              textStyle: { fontSize: { magnitude: 12, unit: 'PT' } },
            },
          }],
        },
      }],
    },
  };

  const result = renderDocument(document, { name: 'Nguyễn Văn A' });
  assert.match(result.html, /<strong><span[^>]*font-weight: 700[^>]*>bạn <\/span><\/strong>/);
  assert.match(result.html, /<strong><span[^>]*font-weight: 700[^>]*>Nguyễn Văn A<\/span><\/strong>/);
});

test('renders subject tokens and retains missing placeholders', () => {
  const result = renderPlainTemplate('Result for {{ position }} / {{missing}}', { position: 'Design' });
  assert.equal(result.text, 'Result for Design / {{missing}}');
  assert.deepEqual(result.unknownTokens, ['missing']);
});

test('removes only the word ban before a collaborator position', () => {
  const document = {
    body: {
      content: [{
        paragraph: {
          elements: [
            { textRun: { content: 'Bạn đã ứng tuyển ban ', textStyle: { italic: true } } },
            { textRun: { content: '{{position}}. Vui lòng liên hệ ban tổ chức.\n', textStyle: { bold: true } } },
          ],
        },
      }],
    },
  };

  const collaborator = renderDocument(document, { position: 'cộng tác viên' });
  assert.doesNotMatch(collaborator.html, /ứng tuyển ban/iu);
  assert.match(collaborator.html, /cộng tác viên/iu);
  assert.match(collaborator.html, /ban tổ chức/iu);

  const department = renderDocument(document, { position: 'Truyền thông' });
  assert.match(department.html, /ban <\/em><strong>/iu);
  assert.match(department.html, /Truyền thông/iu);

  const subject = renderPlainTemplate('Kết quả ban {{position}}', { position: ' CỘNG   TÁC VIÊN ' });
  assert.equal(subject.text, 'Kết quả  CỘNG   TÁC VIÊN ');
});

test('preserves inherited and directly applied Google Docs font families and weights', () => {
  const document = {
    namedStyles: {
      styles: [{
        namedStyleType: 'NORMAL_TEXT',
        textStyle: { weightedFontFamily: { fontFamily: 'Noto Sans', weight: 400 } },
      }],
    },
    body: {
      content: [
        {
          paragraph: {
            paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
            elements: [{ textRun: { content: 'Inherited font\n', textStyle: {} } }],
          },
        },
        {
          paragraph: {
            paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
            elements: [{
              textRun: {
                content: 'Direct font\n',
                textStyle: { weightedFontFamily: { fontFamily: 'Times New Roman', weight: 600 } },
              },
            }],
          },
        },
      ],
    },
  };

  const result = renderDocument(document, {});
  assert.match(result.html, /font-family: &#39;Noto Sans&#39;, Arial, sans-serif/);
  assert.match(result.html, /font-family: &#39;Times New Roman&#39;, Arial, sans-serif/);
  assert.match(result.html, /font-weight: 600/);
});

test('preserves paragraph alignment, line spacing, spacing, shading, and indentation', () => {
  const document = {
    body: {
      content: [{
        paragraph: {
          paragraphStyle: {
            alignment: 'JUSTIFIED',
            direction: 'LEFT_TO_RIGHT',
            lineSpacing: 130,
            spaceAbove: { magnitude: 6, unit: 'PT' },
            spaceBelow: { magnitude: 8, unit: 'PT' },
            indentStart: { magnitude: 18, unit: 'PT' },
            indentFirstLine: { magnitude: 27, unit: 'PT' },
            shading: { backgroundColor: { color: { rgbColor: { red: 1, green: 0.8, blue: 0.6 } } } },
          },
          elements: [{ textRun: { content: 'Formatted paragraph\n' } }],
        },
      }],
    },
  };

  const result = renderDocument(document, {});
  assert.match(result.html, /text-align: justify/);
  assert.match(result.html, /line-height: 130%/);
  assert.match(result.html, /padding-top: 6pt/);
  assert.match(result.html, /padding-bottom: 8pt/);
  assert.match(result.html, /margin-left: 18pt/);
  assert.match(result.html, /text-indent: 9pt/);
  assert.match(result.html, /background-color: rgb\(255, 204, 153\)/);
});

test('renders fixed-width tables, cell formatting, merged cells, and row height', () => {
  const document = {
    body: {
      content: [{
        table: {
          tableStyle: {
            tableColumnProperties: [
              { width: { magnitude: 100, unit: 'PT' } },
              { width: { magnitude: 50, unit: 'PT' } },
            ],
          },
          tableRows: [{
            tableRowStyle: { minRowHeight: { magnitude: 22, unit: 'PT' } },
            tableCells: [
              {
                tableCellStyle: {
                  columnSpan: 2,
                  paddingLeft: { magnitude: 7, unit: 'PT' },
                  backgroundColor: { color: { rgbColor: { blue: 1 } } },
                  contentAlignment: 'MIDDLE',
                },
                content: [{ paragraph: { elements: [{ textRun: { content: 'Merged\n' } }] } }],
              },
              {
                tableCellStyle: { columnSpan: 1 },
                content: [{ paragraph: { elements: [{ textRun: { content: 'phantom\n' } }] } }],
              },
            ],
          }],
        },
      }],
    },
  };

  const result = renderDocument(document, {});
  assert.match(result.html, /width: 150pt/);
  assert.match(result.html, /height: 22pt/);
  assert.match(result.html, /colspan="2"/);
  assert.match(result.html, /valign="middle"/);
  assert.match(result.html, /padding-left: 7pt/);
  assert.match(result.html, /background-color: rgb\(0, 0, 255\)/);
  assert.doesNotMatch(result.html, /phantom/);
});

test('renders inline images and drawing-based rules at their Docs dimensions', () => {
  const document = {
    inlineObjects: {
      image: {
        inlineObjectProperties: {
          embeddedObject: {
            title: 'Logo',
            size: { width: { magnitude: 54, unit: 'PT' }, height: { magnitude: 48, unit: 'PT' } },
            imageProperties: { contentUri: 'https://example.com/logo.png' },
          },
        },
      },
      rule: {
        inlineObjectProperties: {
          embeddedObject: {
            size: { width: { magnitude: 258, unit: 'PT' }, height: { magnitude: 1, unit: 'PT' } },
            embeddedDrawingProperties: {},
          },
        },
      },
    },
    body: {
      content: [{
        paragraph: {
          elements: [
            { inlineObjectElement: { inlineObjectId: 'image' } },
            { inlineObjectElement: { inlineObjectId: 'rule' } },
            { textRun: { content: '\n' } },
          ],
        },
      }],
    },
  };

  const result = renderDocument(document, {});
  assert.match(result.html, /src="https:\/\/example\.com\/logo\.png"/);
  assert.match(result.html, /alt="Logo"/);
  assert.match(result.html, /width: 54pt/);
  assert.match(result.html, /height: 48pt/);
  assert.match(result.html, /border-top: 1pt solid/);
  assert.match(result.html, /width: 258pt/);
});

test('keeps image-based footer layout tables borderless', () => {
  const document = {
    inlineObjects: {
      logo: {
        inlineObjectProperties: {
          embeddedObject: {
            size: { width: { magnitude: 40, unit: 'PT' }, height: { magnitude: 40, unit: 'PT' } },
            imageProperties: { contentUri: 'https://example.com/logo.png' },
          },
        },
      },
    },
    body: {
      content: [{
        table: {
          tableStyle: { tableColumnProperties: [{ width: { magnitude: 100, unit: 'PT' } }] },
          tableRows: [{
            tableCells: [{
              tableCellStyle: {},
              content: [{ paragraph: { elements: [
                { inlineObjectElement: { inlineObjectId: 'logo' } },
                { textRun: { content: '\n' } },
              ] } }],
            }],
          }],
        },
      }],
    },
  };

  const result = renderDocument(document, {});
  assert.match(result.html, /<td[^>]+border: 0/);
  assert.doesNotMatch(result.html, /<td[^>]+border: 1px/);
});
