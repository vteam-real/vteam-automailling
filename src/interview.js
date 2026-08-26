import { sendHtmlEmail } from './mailer.js';
import { renderDocument, renderPlainTemplate } from './templates.js';

function requiredValue(name, value) {
  const normalized = String(value ?? '').trim();
  if (!normalized) throw new Error(`${name} must be a non-empty string.`);
  return normalized;
}

export async function sendInterviewSlotConfirmation({
  docs,
  gmail,
  config,
  to,
  name,
  time,
  date,
  interviewTime,
  room,
  rowData,
  values = {},
  logger = console,
}) {
  const rowValue = (column) => rowData?.[config?.columns?.[column]];
  const templateDocId = requiredValue('config.interviewConfirmationDocId', config?.interviewConfirmationDocId);
  const recipient = requiredValue('to', to ?? rowValue('email'));
  const recipientName = requiredValue('name', name ?? rowValue('name'));
  const timeValue = time ?? interviewTime ?? rowValue('time');
  requiredValue('time', timeValue);
  const scheduledTime = String(timeValue);
  const scheduledDate = requiredValue('date', date ?? rowValue('date'));
  const interviewRoom = requiredValue('room', room ?? rowValue('room'));
  const subjectTemplate = requiredValue(
    'config.subjects.interviewConfirmation',
    config?.subjects?.interviewConfirmation,
  );

  const response = await docs.documents.get({ documentId: templateDocId });
  const templateValues = {
    ...rowData,
    ...values,
    name: recipientName,
    time: scheduledTime,
    date: scheduledDate,
    interviewTime: scheduledTime,
    room: interviewRoom,
  };
  const body = renderDocument(response.data, templateValues, {
    replacements: {
      '[TÊN]': recipientName,
      '[Giờ - ngày]': interviewTime ?? `${scheduledTime}${scheduledDate}`,
      '[Số phòng]': interviewRoom,
    },
  });
  const subject = renderPlainTemplate(subjectTemplate, templateValues);
  const unknownTokens = [...new Set([...body.unknownTokens, ...subject.unknownTokens])];
  if (unknownTokens.length) {
    logger.warn(`Unknown interview template token(s) left unchanged: ${unknownTokens.join(', ')}`);
  }

  const sent = await sendHtmlEmail(gmail, { to: recipient, subject: subject.text, html: body.html });
  return { messageId: sent.data?.id ?? null, subject: subject.text, unknownTokens };
}
