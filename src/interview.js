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
  const scheduledTime = time ?? interviewTime ?? rowValue('time') ?? rowData?.time;
  const scheduledDate = date ?? rowValue('date') ?? rowData?.date;
  const interviewRoom = room ?? rowValue('room') ?? rowData?.room;
  const subjectTemplate = requiredValue(
    'config.subjects.interviewConfirmation',
    config?.subjects?.interviewConfirmation,
  );

  const response = await docs.documents.get({ documentId: templateDocId });
  const templateValues = {
    ...rowData,
    ...values,
    name: recipientName,
    ...(scheduledTime == null ? {} : { time: String(scheduledTime), interviewTime: String(scheduledTime) }),
    ...(scheduledDate == null ? {} : { date: String(scheduledDate) }),
    ...(interviewRoom == null ? {} : { room: String(interviewRoom) }),
  };
  const body = renderDocument(response.data, templateValues, {
    replacements: {
      '[TÊN]': recipientName,
      ...(scheduledTime == null && scheduledDate == null ? {} : { '[Giờ - ngày]': interviewTime ?? `${scheduledTime ?? ''}${scheduledDate ?? ''}` }),
      ...(interviewRoom == null ? {} : { '[Số phòng]': interviewRoom }),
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
