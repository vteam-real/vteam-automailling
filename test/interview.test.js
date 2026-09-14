import test from 'node:test';
import assert from 'node:assert/strict';
import { sendInterviewSlotConfirmation } from '../src/interview.js';

test('renders and sends an interview slot confirmation from its Google Doc template', async () => {
  let docsRequest;
  let gmailRequest;
  const docs = {
    documents: {
      get: async (request) => {
        docsRequest = request;
        return { data: { body: { content: [{ paragraph: { elements: [{ textRun: {
          content: 'Thân gửi {{name}}. Thời gian: {{time}}{{date}}. Địa điểm: phòng {{room}}. [MENTOR]\n',
        } }] } }] } } };
      },
    },
  };
  const gmail = { users: { messages: { send: async (request) => {
    gmailRequest = request;
    return { data: { id: 'message-1' } };
  } } } };

  const result = await sendInterviewSlotConfirmation({
    docs,
    gmail,
    config: {
      interviewConfirmationDocId: 'interview-doc',
      subjects: { interviewConfirmation: 'Lịch phỏng vấn của {{name}}' },
      columns: {
        email: 'candidate_email', name: 'candidate_name', time: 'slot_time',
        date: 'slot_date', room: 'interview_room',
      },
    },
    rowData: {
      candidate_email: 'an@example.com',
      candidate_name: 'An',
      slot_time: '09:30, ',
      slot_date: '30/08/2026',
      interview_room: 'A101',
    },
  });

  assert.deepEqual(docsRequest, { documentId: 'interview-doc' });
  const mime = Buffer.from(gmailRequest.requestBody.raw, 'base64url').toString('utf8');
  const encodedBody = mime.split('\r\n\r\n')[1].replaceAll('\r\n', '');
  const html = Buffer.from(encodedBody, 'base64').toString('utf8');
  assert.match(html, /Thân gửi .*An/);
  assert.match(html, /09:30, 30\/08\/2026/);
  assert.match(html, /phòng A101/);
  assert.match(html, /\[MENTOR\]/);
  assert.doesNotMatch(html, /\[(?:TÊN|Giờ - ngày|Số phòng)\]/);
  assert.deepEqual(result, {
    messageId: 'message-1',
    subject: 'Lịch phỏng vấn của An',
    unknownTokens: [],
  });
});

test('allows a static interview template without slot fields', async () => {
  const sends = [];
  const result = await sendInterviewSlotConfirmation({
    docs: { documents: { get: async () => ({ data: {
      body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Hello {{name}}\n' } }] } }] },
    } }) } },
    gmail: { users: { messages: { send: async (request) => { sends.push(request); return { data: { id: '1' } }; } } } },
    config: { interviewConfirmationDocId: 'doc', subjects: { interviewConfirmation: 'Interview' } },
    to: 'an@example.com',
    name: 'An',
  });
  assert.equal(result.messageId, '1');
  assert.equal(sends.length, 1);
});
