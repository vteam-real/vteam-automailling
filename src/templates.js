const TOKEN_PATTERN = /{{\s*([^{}]+?)\s*}}/g;

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeLink(url) {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

function rgbToCss(optionalColor) {
  const rgb = optionalColor?.color?.rgbColor ?? optionalColor?.rgbColor;
  if (!rgb || !['red', 'green', 'blue'].some((key) => Object.hasOwn(rgb, key))) return null;
  const component = (value = 0) => Math.max(0, Math.min(255, Math.round(value * 255)));
  return `rgb(${component(rgb.red)}, ${component(rgb.green)}, ${component(rgb.blue)})`;
}

function dimensionToCss(dimension) {
  if (dimension?.magnitude === undefined || dimension?.magnitude === null) return null;
  const units = { PT: 'pt', PX: 'px', IN: 'in', CM: 'cm', MM: 'mm' };
  return `${dimension.magnitude}${units[dimension.unit] ?? String(dimension.unit ?? 'PT').toLowerCase()}`;
}

function dimensionMagnitude(dimension) {
  return Number.isFinite(dimension?.magnitude) ? dimension.magnitude : 0;
}

function styleAttribute(declarations) {
  const css = declarations.filter(Boolean).join('; ');
  return css ? ` style="${escapeHtml(css)}"` : '';
}

function styleKey(style) {
  return JSON.stringify(style ?? {});
}

function isCollaboratorPosition(value) {
  return String(value ?? '').trim().toLocaleLowerCase('vi-VN').replaceAll(/\s+/g, ' ') === 'cộng tác viên';
}

function cssFontFamily(fontFamily) {
  const escaped = String(fontFamily).replaceAll('\\', '\\\\').replaceAll("'", "\\'");
  return `'${escaped}', Arial, sans-serif`;
}

function borderCss(border) {
  const width = dimensionToCss(border?.width);
  if (!width || dimensionMagnitude(border.width) <= 0) return null;
  const style = border.dashStyle === 'DASH' ? 'dashed' : border.dashStyle === 'DOT' ? 'dotted' : 'solid';
  return `${width} ${style} ${rgbToCss(border.color) ?? 'rgb(0, 0, 0)'}`;
}

function namedStyle(document, namedStyleType) {
  return document.namedStyles?.styles?.find((style) => style.namedStyleType === namedStyleType) ?? {};
}

function effectiveTextStyle(document, paragraph, runStyle = {}) {
  const normal = namedStyle(document, 'NORMAL_TEXT').textStyle ?? {};
  const selected = namedStyle(document, paragraph.paragraphStyle?.namedStyleType ?? 'NORMAL_TEXT').textStyle ?? {};
  return { ...normal, ...selected, ...runStyle };
}

function effectiveParagraphStyle(document, paragraph) {
  const normal = namedStyle(document, 'NORMAL_TEXT').paragraphStyle ?? {};
  const selected = namedStyle(document, paragraph.paragraphStyle?.namedStyleType ?? 'NORMAL_TEXT').paragraphStyle ?? {};
  return { ...normal, ...selected, ...(paragraph.paragraphStyle ?? {}) };
}

function renderStyledText(text, style = {}) {
  if (!text) return '';
  let output = escapeHtml(text).replaceAll('\n', '<br>');
  const css = [];
  const color = rgbToCss(style.foregroundColor);
  const background = rgbToCss(style.backgroundColor);
  if (color) css.push(`color: ${color}`);
  if (background) css.push(`background-color: ${background}`);
  if (style.fontSize?.magnitude !== undefined) css.push(`font-size: ${dimensionToCss(style.fontSize)}`);
  if (style.weightedFontFamily?.fontFamily) css.push(`font-family: ${cssFontFamily(style.weightedFontFamily.fontFamily)}`);
  if (style.bold) css.push('font-weight: 700');
  else if (style.weightedFontFamily?.weight && style.weightedFontFamily.weight !== 400) css.push(`font-weight: ${style.weightedFontFamily.weight}`);
  const decorations = [];
  if (style.underline) decorations.push('underline');
  if (style.strikethrough) decorations.push('line-through');
  if (decorations.length) css.push(`text-decoration: ${decorations.join(' ')}`);
  if (style.smallCaps) css.push('font-variant: small-caps');
  if (css.length) output = `<span${styleAttribute(css)}>${output}</span>`;
  if (style.bold) output = `<strong>${output}</strong>`;
  if (style.italic) output = `<em>${output}</em>`;
  if (style.baselineOffset === 'SUPERSCRIPT') output = `<sup>${output}</sup>`;
  if (style.baselineOffset === 'SUBSCRIPT') output = `<sub>${output}</sub>`;
  const link = safeLink(style.link?.url);
  if (link) output = `<a href="${escapeHtml(link)}">${output}</a>`;
  return output;
}

function renderInlineObject(document, inlineObjectId) {
  const embedded = document.inlineObjects?.[inlineObjectId]?.inlineObjectProperties?.embeddedObject;
  if (!embedded) return '';
  const width = dimensionToCss(embedded.size?.width);
  const height = dimensionToCss(embedded.size?.height);
  const widthMagnitude = dimensionMagnitude(embedded.size?.width);
  const heightMagnitude = dimensionMagnitude(embedded.size?.height);
  const source = safeLink(embedded.imageProperties?.contentUri);

  if (source) {
    const alt = embedded.title ?? embedded.description ?? '';
    return `<img src="${escapeHtml(source)}" alt="${escapeHtml(alt)}"${styleAttribute([
      'display: inline-block', 'border: 0', 'outline: none', 'text-decoration: none',
      width && `width: ${width}`, height && `height: ${height}`,
      'max-width: 100%', 'vertical-align: middle',
    ])}>`;
  }

  // Docs exposes a drawing's size but not its pixels. Thin drawings in email
  // templates are normally rules, so preserve their geometry as CSS rules.
  if (widthMagnitude <= 3 && heightMagnitude > widthMagnitude) {
    return `<span${styleAttribute([
      'display: inline-block', `height: ${height ?? '1em'}`,
      `border-left: ${widthMagnitude || 1}pt solid rgb(0, 0, 0)`, 'vertical-align: middle',
    ])}>&nbsp;</span>`;
  }
  if (heightMagnitude <= 3 && widthMagnitude > heightMagnitude) {
    return `<span${styleAttribute([
      'display: inline-block', `width: ${width ?? '100%'}`,
      `border-top: ${heightMagnitude || 1}pt solid rgb(0, 0, 0)`, 'line-height: 0', 'vertical-align: middle',
    ])}></span>`;
  }

  return `<span${styleAttribute(['display: inline-block', width && `width: ${width}`, height && `height: ${height}`])}></span>`;
}

function paragraphUnits(document, paragraph) {
  const units = [];
  for (const element of paragraph.elements ?? []) {
    const run = element.textRun;
    if (run?.content) {
      const style = effectiveTextStyle(document, paragraph, run.textStyle ?? {});
      for (const character of run.content) units.push({ type: 'text', character, style });
    } else if (element.inlineObjectElement?.inlineObjectId) {
      units.push({ type: 'object', inlineObjectId: element.inlineObjectElement.inlineObjectId });
    } else if (element.horizontalRule) {
      units.push({ type: 'html', html: '<span style="display: inline-block; width: 100%; border-top: 1px solid rgb(0, 0, 0);"></span>' });
    } else if (element.pageBreak) {
      units.push({ type: 'html', html: '<br>' });
    }
  }
  if (units.at(-1)?.type === 'text' && units.at(-1).character === '\n') units.pop();
  return units;
}

function renderRange(document, units, start, end, styleOverride = {}) {
  let output = '';
  let cursor = start;
  while (cursor < end) {
    const unit = units[cursor];
    if (unit.type === 'object') {
      output += renderInlineObject(document, unit.inlineObjectId);
      cursor += 1;
      continue;
    }
    if (unit.type === 'html') {
      output += unit.html;
      cursor += 1;
      continue;
    }
    const style = { ...unit.style, ...styleOverride };
    const key = styleKey(unit.style);
    let next = cursor + 1;
    while (next < end && units[next].type === 'text' && styleKey(units[next].style) === key) next += 1;
    output += renderStyledText(units.slice(cursor, next).map((item) => item.character).join(''), style);
    cursor = next;
  }
  return output;
}

function literalMatches(text, replacements) {
  const matches = [];
  for (const [token, value] of Object.entries(replacements)) {
    if (!token) continue;
    let index = text.indexOf(token);
    while (index !== -1) {
      matches.push({ index, original: token, token: null, value });
      index = text.indexOf(token, index + token.length);
    }
  }
  return matches;
}

function templateMatches(text, replacements) {
  const matches = [...text.matchAll(TOKEN_PATTERN)].map((match) => ({
    index: match.index,
    original: match[0],
    token: match[1].trim(),
  }));
  matches.push(...literalMatches(text, replacements));
  matches.sort((left, right) => left.index - right.index || right.original.length - left.original.length);

  const nonOverlapping = [];
  let nextAvailableIndex = 0;
  for (const match of matches) {
    if (match.index < nextAvailableIndex) continue;
    nonOverlapping.push(match);
    nextAvailableIndex = match.index + match.original.length;
  }
  return nonOverlapping;
}

function renderInline(document, paragraph, values, unknownTokens, replacements) {
  const units = paragraphUnits(document, paragraph);
  const plainText = units.map((unit) => (unit.type === 'text' ? unit.character : '\uFFFC')).join('');
  let output = '';
  let cursor = 0;
  for (const match of templateMatches(plainText, replacements)) {
    const token = match.token;
    const hasValue = token === null || Object.hasOwn(values, token);
    const value = token === null ? match.value : values[token];
    const isGreetingName = token === 'name' && /^\s*Thân gửi(?: bạn)?\s*$/iu.test(plainText.slice(0, match.index));
    const greetingPrefix = isGreetingName ? /bạn\s*$/iu.exec(plainText.slice(cursor, match.index)) : null;
    const positionPrefix = hasValue && token === 'position' && isCollaboratorPosition(value)
      ? /\bban\s*$/iu.exec(plainText.slice(cursor, match.index))
      : null;
    if (positionPrefix) {
      output += renderRange(document, units, cursor, cursor + positionPrefix.index);
    } else if (greetingPrefix) {
      const boldStart = cursor + greetingPrefix.index;
      output += renderRange(document, units, cursor, boldStart);
      output += renderRange(document, units, boldStart, match.index, { bold: true });
    } else output += renderRange(document, units, cursor, match.index);
    if (hasValue) {
      const tokenStyle = { ...(units[match.index]?.style ?? {}), ...(isGreetingName ? { bold: true } : {}) };
      output += renderStyledText(value, tokenStyle);
    }
    else {
      unknownTokens.add(token);
      output += renderRange(document, units, match.index, match.index + match.original.length);
    }
    cursor = match.index + match.original.length;
  }
  output += renderRange(document, units, cursor, units.length);
  return output;
}

function paragraphCss(document, paragraph, { forList = false } = {}) {
  const style = effectiveParagraphStyle(document, paragraph);
  const direction = style.direction === 'RIGHT_TO_LEFT' ? 'rtl' : 'ltr';
  const alignments = { START: direction === 'rtl' ? 'right' : 'left', END: direction === 'rtl' ? 'left' : 'right', CENTER: 'center', JUSTIFIED: 'justify' };
  const indentStart = dimensionMagnitude(style.indentStart);
  const indentFirstLine = dimensionMagnitude(style.indentFirstLine);
  const shading = rgbToCss(style.shading?.backgroundColor);
  const css = [
    'margin-top: 0', 'margin-right: 0', 'margin-bottom: 0', 'margin-left: 0',
    style.spaceAbove?.magnitude !== undefined && `padding-top: ${dimensionToCss(style.spaceAbove)}`,
    style.spaceBelow?.magnitude !== undefined && `padding-bottom: ${dimensionToCss(style.spaceBelow)}`,
    style.lineSpacing && `line-height: ${style.lineSpacing}%`,
    alignments[style.alignment] && `text-align: ${alignments[style.alignment]}`,
    `direction: ${direction}`,
    !forList && indentStart > 0 && `margin-${direction === 'rtl' ? 'right' : 'left'}: ${dimensionToCss(style.indentStart)}`,
    !forList && indentFirstLine !== indentStart && `text-indent: ${indentFirstLine - indentStart}pt`,
    style.indentEnd?.magnitude > 0 && `margin-${direction === 'rtl' ? 'left' : 'right'}: ${dimensionToCss(style.indentEnd)}`,
    shading && `background-color: ${shading}`,
  ];
  for (const [name, property] of [['top', 'borderTop'], ['right', 'borderRight'], ['bottom', 'borderBottom'], ['left', 'borderLeft']]) {
    const border = borderCss(style[property]);
    if (border) css.push(`border-${name}: ${border}`);
  }
  return css;
}

function orderedMarker(number, glyphType) {
  if (/ALPHA/.test(glyphType)) return `${String.fromCharCode(96 + ((number - 1) % 26) + 1)}.`;
  if (/ROMAN/.test(glyphType)) {
    const values = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let value = number;
    let roman = '';
    for (const [amount, glyph] of values) while (value >= amount) { roman += glyph; value -= amount; }
    return `${roman}.`;
  }
  return `${number}.`;
}

function renderListParagraph(document, paragraph, content, listCounters) {
  const level = paragraph.bullet?.nestingLevel ?? 0;
  const listId = paragraph.bullet?.listId;
  const listLevel = document.lists?.[listId]?.listProperties?.nestingLevels?.[level] ?? {};
  const glyphType = listLevel.glyphType ?? '';
  const ordered = /DECIMAL|ALPHA|ROMAN/.test(glyphType);
  const counterKey = `${listId}:${level}`;
  const number = (listCounters.get(counterKey) ?? (listLevel.startNumber ?? 1) - 1) + 1;
  listCounters.set(counterKey, number);
  const marker = ordered ? orderedMarker(number, glyphType) : '•';
  const indentStart = dimensionMagnitude(listLevel.indentStart) || 36 * (level + 1);
  const indentFirstLine = dimensionMagnitude(listLevel.indentFirstLine) || Math.max(0, indentStart - 18);
  const markerWidth = Math.max(12, indentStart - indentFirstLine);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${styleAttribute(['border-collapse: collapse', `margin-left: ${indentFirstLine}pt`])}><tr><td valign="top"${styleAttribute([`width: ${markerWidth}pt`, `min-width: ${markerWidth}pt`, 'padding: 0'])}>${escapeHtml(marker)}</td><td valign="top" style="padding: 0"><div${styleAttribute(paragraphCss(document, paragraph, { forList: true }))}>${content || '&nbsp;'}</div></td></tr></table>`;
}

function cellCss(cellStyle, { borderless = false } = {}) {
  const background = rgbToCss(cellStyle.backgroundColor);
  const css = [
    borderless ? 'border: 0' : 'border: 1px solid rgb(0, 0, 0)',
    `padding-top: ${dimensionToCss(cellStyle.paddingTop) ?? '5pt'}`,
    `padding-right: ${dimensionToCss(cellStyle.paddingRight) ?? '5pt'}`,
    `padding-bottom: ${dimensionToCss(cellStyle.paddingBottom) ?? '5pt'}`,
    `padding-left: ${dimensionToCss(cellStyle.paddingLeft) ?? '5pt'}`,
    background && `background-color: ${background}`,
  ];
  for (const [name, property] of [['top', 'borderTop'], ['right', 'borderRight'], ['bottom', 'borderBottom'], ['left', 'borderLeft']]) {
    const border = borderCss(cellStyle[property]);
    if (border) css.push(`border-${name}: ${border}`);
  }
  return css;
}

function tableContainsInlineObject(table) {
  for (const row of table.tableRows ?? []) {
    for (const cell of row.tableCells ?? []) {
      for (const element of cell.content ?? []) {
        if (element.paragraph?.elements?.some((item) => item.inlineObjectElement)) return true;
        if (element.table && tableContainsInlineObject(element.table)) return true;
      }
    }
  }
  return false;
}

function renderTable(document, table, values, unknownTokens, listCounters, replacements) {
  const columns = table.tableStyle?.tableColumnProperties ?? [];
  const widths = columns.map((column) => dimensionToCss(column.width));
  const totalWidth = columns.reduce((sum, column) => sum + dimensionMagnitude(column.width), 0);
  const borderless = tableContainsInlineObject(table);
  let html = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${styleAttribute(['border-collapse: collapse', 'table-layout: fixed', totalWidth > 0 && `width: ${totalWidth}pt`, 'max-width: 100%'])}>`;
  if (widths.some(Boolean)) html += `<colgroup>${widths.map((width) => `<col${styleAttribute([width && `width: ${width}`])}>`).join('')}</colgroup>`;

  const occupiedUntilRow = [];
  const columnCount = columns.length || Math.max(0, ...(table.tableRows ?? []).map((row) => row.tableCells?.length ?? 0));
  for (const [rowIndex, row] of (table.tableRows ?? []).entries()) {
    const minHeight = dimensionToCss(row.tableRowStyle?.minRowHeight);
    html += `<tr${styleAttribute([minHeight && `height: ${minHeight}`])}>`;
    let columnIndex = 0;
    for (const cell of row.tableCells ?? []) {
      while (occupiedUntilRow[columnIndex] >= rowIndex) columnIndex += 1;
      if (columnIndex >= columnCount) break;
      const colSpan = Math.min(Math.max(1, cell.tableCellStyle?.columnSpan ?? 1), columnCount - columnIndex);
      const rowSpan = Math.max(1, cell.tableCellStyle?.rowSpan ?? 1);
      for (let offset = 0; offset < colSpan; offset += 1) occupiedUntilRow[columnIndex + offset] = rowIndex + rowSpan - 1;
      const alignment = { TOP: 'top', MIDDLE: 'middle', BOTTOM: 'bottom' }[cell.tableCellStyle?.contentAlignment] ?? 'top';
      html += `<td valign="${alignment}"${colSpan > 1 ? ` colspan="${colSpan}"` : ''}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}${styleAttribute(cellCss(cell.tableCellStyle ?? {}, { borderless }))}>`;
      html += renderStructuralElements(document, cell.content, values, unknownTokens, listCounters, replacements);
      html += '</td>';
      columnIndex += colSpan;
    }
    html += '</tr>';
  }
  return `${html}</table>`;
}

function renderStructuralElements(document, elements, values, unknownTokens, listCounters = new Map(), replacements = {}) {
  let html = '';
  for (const element of elements ?? []) {
    if (element.paragraph) {
      const content = renderInline(document, element.paragraph, values, unknownTokens, replacements);
      if (element.paragraph.bullet) html += renderListParagraph(document, element.paragraph, content, listCounters);
      else html += `<div${styleAttribute(paragraphCss(document, element.paragraph))}>${content || '&nbsp;'}</div>`;
    } else if (element.table) html += renderTable(document, element.table, values, unknownTokens, listCounters, replacements);
    else if (element.tableOfContents) html += renderStructuralElements(document, element.tableOfContents.content, values, unknownTokens, listCounters, replacements);
    else if (element.sectionBreak) html += '<br>';
  }
  return html;
}

function documentWrapperCss(document) {
  const normal = namedStyle(document, 'NORMAL_TEXT').textStyle ?? {};
  const pageWidth = dimensionMagnitude(document.documentStyle?.pageSize?.width);
  const contentWidth = pageWidth - dimensionMagnitude(document.documentStyle?.marginLeft) - dimensionMagnitude(document.documentStyle?.marginRight);
  const background = rgbToCss(document.documentStyle?.background);
  return [
    'box-sizing: border-box', 'margin: 0 auto', 'padding: 0',
    contentWidth > 0 && `width: ${contentWidth}pt`, 'max-width: 100%',
    normal.weightedFontFamily?.fontFamily && `font-family: ${cssFontFamily(normal.weightedFontFamily.fontFamily)}`,
    normal.fontSize?.magnitude !== undefined && `font-size: ${dimensionToCss(normal.fontSize)}`,
    rgbToCss(normal.foregroundColor) && `color: ${rgbToCss(normal.foregroundColor)}`,
    background && `background-color: ${background}`,
  ];
}

export function renderDocument(document, values, { replacements = {} } = {}) {
  const unknownTokens = new Set();
  const body = renderStructuralElements(document, document.body?.content, values, unknownTokens, new Map(), replacements);
  const html = `<div${styleAttribute(documentWrapperCss(document))}>${body}</div>`;
  return { html, unknownTokens: [...unknownTokens] };
}

export function renderPlainTemplate(template, values) {
  const unknownTokens = new Set();
  const filteredTemplate = isCollaboratorPosition(values.position)
    ? template.replaceAll(/\bban\s*(?=\{\{\s*position\s*\}\})/giu, '')
    : template;
  const text = filteredTemplate.replace(TOKEN_PATTERN, (original, rawToken) => {
    const token = rawToken.trim();
    if (!Object.hasOwn(values, token)) {
      unknownTokens.add(token);
      return original;
    }
    return String(values[token]);
  });
  return { text, unknownTokens: [...unknownTokens] };
}
