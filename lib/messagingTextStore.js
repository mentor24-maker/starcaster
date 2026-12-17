'use strict';

const { sbQuery, tableConfig } = require('./supabase');
const {
  scopedListQuery,
  scopedIdQuery,
  scopedInsertRow,
  scopedPatchRow,
} = require('./projectScope');

function defaultNormalize(value) {
  return value;
}

function createMessagingTextStore(options) {
  const {
    tableKey,
    field,
    label = field,
    maxLength = 4000,
    normalize = defaultNormalize,
    extraFields = [],
    splitTopicCategory = false,
    leanSchema = false,
    multiline = false,
  } = options || {};

  function table() {
    return tableConfig()[tableKey];
  }

  function clean(value, max = maxLength) {
    return String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
  }

  // Like clean(), but keeps author-entered line breaks: collapses runs of
  // spaces/tabs within a line, trims whitespace hugging each newline, and caps
  // consecutive blank lines at one. Used for multi-line body copy (e.g. post
  // text) where paragraphs must survive the round-trip and reach the publisher.
  function cleanMultiline(value, max = maxLength) {
    return String(value || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\s+|\s+$/g, '')
      .slice(0, max);
  }

  const cleanField = multiline ? cleanMultiline : clean;

  function normalizeFieldValue(value) {
    return cleanField(normalize(cleanField(value, maxLength)) || '', maxLength);
  }

  function cleanTopic(input) {
    return clean(input?.topic != null ? input.topic : input?.category, 240);
  }

  function errorText(res) {
    return String(res?.error || res?.message || res?.raw?.message || '').toLowerCase();
  }

  function shouldRetryWithLegacyCategory(res) {
    const text = errorText(res);
    return text.includes('topic') && (text.includes('column') || text.includes('schema cache'));
  }

  function shouldRetryWithoutSplitCategoryColumn(res) {
    if (!splitTopicCategory) return false;
    const text = errorText(res);
    return text.includes('category') && (text.includes('column') || text.includes('schema cache'));
  }

  function withoutSplitCategory(row) {
    if (!splitTopicCategory) return row;
    const copy = { ...row };
    delete copy.category;
    return copy;
  }

  function shouldRetryWithoutFeedback(res) {
    const text = errorText(res);
    return text.includes('feedback') && (text.includes('column') || text.includes('schema cache'));
  }

  function shouldRetryWithoutPromptId(res) {
    const text = errorText(res);
    return text.includes('prompt_id') && (text.includes('column') || text.includes('schema cache'));
  }

  function shouldRetryWithoutQualityScore(res) {
    const text = errorText(res);
    return text.includes('quality_score') && (text.includes('column') || text.includes('schema cache'));
  }

  function rowToItem(row) {
    if (!row) return null;
    const topic = splitTopicCategory
      ? clean(row.topic, 240)
      : clean(row.topic != null ? row.topic : row.category, 240);
    const category = splitTopicCategory
      ? clean(row.category, 240)
      : topic;
    const item = {
      id: Number(row.id || 0) || 0,
      [field]: normalizeFieldValue(row[field]),
      topic,
      category,
      created_at: String(row.created_at || ''),
      updated_at: String(row.updated_at || ''),
    };
    if (!leanSchema) {
      item.feedback = clean(row.feedback, 12000);
      item.prompt_id = Number(row.prompt_id || 0) || null;
      item.quality_score = Math.max(0, Math.min(Number(row.quality_score || 0) || 0, 5));
      item.campaign_id = row.campaign_id != null ? (Number(row.campaign_id) || null) : null;
    }
    extraFields.forEach((extra) => {
      const key = String(extra?.key || '').trim();
      if (!key) return;
      if (extra.type === 'number') {
        item[key] = Number(row[key] || 0) || null;
      } else {
        item[key] = clean(row[key], Number(extra.maxLength || 4000) || 4000);
      }
    });
    return item;
  }

  function shouldRetryWithoutCampaignId(res) {
    const text = errorText(res);
    return text.includes('campaign_id') && (text.includes('column') || text.includes('schema cache'));
  }

  function has(input, key) {
    return input != null && input[key] !== undefined;
  }

  // An update changes only the fields the request sent (SC-1090): a bulk
  // "change topic" sends the text and the topic, and must not wipe the rating
  // and notes it never mentioned. Create (partial = false) still fills every
  // column, defaulting what was not sent.
  function inputToRow(input, partial = false) {
    const row = {
      [field]: normalizeFieldValue(input?.[field]),
    };
    if (!partial || has(input, 'topic') || has(input, 'category')) {
      row.topic = splitTopicCategory ? clean(input?.topic, 240) : cleanTopic(input);
    }
    if (!leanSchema) {
      if (!partial || has(input, 'feedback')) row.feedback = clean(input?.feedback, 12000);
      if (!partial || has(input, 'prompt_id')) row.prompt_id = Number(input?.prompt_id || 0) || null;
      if (!partial || has(input, 'quality_score')) {
        row.quality_score = Math.max(0, Math.min(Number(input?.quality_score || 0) || 0, 5));
      }
    }
    if (splitTopicCategory && (!partial || has(input, 'category'))) {
      row.category = clean(input?.category, 240);
    }
    extraFields.forEach((extra) => {
      const key = String(extra?.key || '').trim();
      if (!key) return;
      if (partial && !has(input, key)) return;
      if (extra.type === 'number') {
        row[key] = Number(input?.[key] || 0) || null;
      } else {
        const normalized = typeof extra.normalize === 'function' ? extra.normalize(input?.[key]) : input?.[key];
        row[key] = clean(normalized, Number(extra.maxLength || 4000) || 4000);
      }
    });
    if (input?.campaign_id != null) {
      const cid = Number(input.campaign_id) || 0;
      if (cid) row.campaign_id = cid;
    }
    return row;
  }

  // Text over the limit used to be cut off silently. Refuse it and name the limit.
  function tooLongError(input) {
    const raw = cleanField(input?.[field], Number.MAX_SAFE_INTEGER);
    if (raw.length > maxLength) {
      return {
        ok: false,
        status: 400,
        code: 'VALIDATION_ERROR',
        error: `${label} is too long: ${raw.length} characters, and the limit is ${maxLength}. Shorten it and save again.`,
      };
    }
    return null;
  }

  function shouldRetryWithoutExtraFields(res) {
    if (!extraFields.length) return false;
    const text = errorText(res);
    if (!text.includes('column') && !text.includes('schema cache')) return false;
    return extraFields.some((extra) => {
      const key = String(extra?.key || '').trim().toLowerCase();
      return key && text.includes(key);
    });
  }

  function withoutExtraFields(row) {
    const copy = { ...row };
    extraFields.forEach((extra) => {
      const key = String(extra?.key || '').trim();
      if (key) delete copy[key];
    });
    return copy;
  }

  async function list(limit = 5000, scope = null) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 5000, 5000));
    const query = await scopedListQuery(table(), `select=*&order=created_at.desc&limit=${safeLimit}`, scope);
    const res = await sbQuery({
      method: 'GET',
      table: table(),
      query,
    });
    if (!res.ok) return res;
    return {
      ok: true,
      status: 200,
      data: Array.isArray(res.data) ? res.data.map(rowToItem) : [],
    };
  }

  async function create(input, scope = null) {
    const tooLong = tooLongError(input);
    if (tooLong) return tooLong;
    const row = await scopedInsertRow(table(), inputToRow(input), scope);
    let res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [row],
    });
    if (!res.ok && shouldRetryWithoutFeedback(res)) {
      const noFeedbackRow = { ...row };
      delete noFeedbackRow.feedback;
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [noFeedbackRow],
      });
    }
    if (!res.ok && shouldRetryWithoutPromptId(res)) {
      const noPromptRow = { ...row };
      delete noPromptRow.prompt_id;
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [noPromptRow],
      });
    }
    if (!res.ok && shouldRetryWithoutQualityScore(res)) {
      const noQualityRow = { ...row };
      delete noQualityRow.quality_score;
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [noQualityRow],
      });
    }
    if (!res.ok && shouldRetryWithoutCampaignId(res)) {
      const noCampaignRow = { ...row };
      delete noCampaignRow.campaign_id;
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [noCampaignRow],
      });
    }
    if (!res.ok && shouldRetryWithoutExtraFields(res)) {
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [withoutExtraFields(row)],
      });
    }
    if (!res.ok && shouldRetryWithoutSplitCategoryColumn(res)) {
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [withoutSplitCategory(withoutExtraFields(row))],
      });
    }
    if (!res.ok && shouldRetryWithLegacyCategory(res)) {
      const legacyBody = withoutExtraFields({ ...row, category: cleanTopic(input) });
      delete legacyBody.topic;
      if (!shouldRetryWithoutFeedback(res) && row.feedback) legacyBody.feedback = row.feedback;
      if (!shouldRetryWithoutPromptId(res) && row.prompt_id) legacyBody.prompt_id = row.prompt_id;
      if (!shouldRetryWithoutQualityScore(res) && row.quality_score) legacyBody.quality_score = row.quality_score;
      res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'select=*',
        headers: { Prefer: 'return=representation' },
        body: [await scopedInsertRow(table(), legacyBody, scope)],
      });
      if (!res.ok && shouldRetryWithoutFeedback(res)) {
        res = await sbQuery({
          method: 'POST',
          table: table(),
          query: 'select=*',
          headers: { Prefer: 'return=representation' },
          body: [await scopedInsertRow(table(), { [field]: row[field], category: cleanTopic(input) }, scope)],
        });
      }
    }
    if (!res.ok) return res;
    const created = Array.isArray(res.data) ? res.data[0] : res.data;
    return { ok: true, status: 201, data: rowToItem(created) };
  }

  async function update(id, input, scope = null) {
    const itemId = Number(id || 0) || 0;
    if (!itemId) return { ok: false, status: 400, error: 'id is required' };
    const tooLong = tooLongError(input);
    if (tooLong) return tooLong;
    const row = await scopedPatchRow(table(), inputToRow(input, true), scope);
    const query = await scopedIdQuery(table(), `id=eq.${itemId}&select=*`, scope);
    let res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: row,
    });
    if (!res.ok && shouldRetryWithoutFeedback(res)) {
      const noFeedbackRow = { ...row };
      delete noFeedbackRow.feedback;
      res = await sbQuery({
        method: 'PATCH',
        table: table(),
        query,
        headers: { Prefer: 'return=representation' },
        body: noFeedbackRow,
      });
    }
    if (!res.ok && shouldRetryWithoutPromptId(res)) {
      const noPromptRow = { ...row };
      delete noPromptRow.prompt_id;
      res = await sbQuery({
        method: 'PATCH',
        table: table(),
        query,
        headers: { Prefer: 'return=representation' },
        body: noPromptRow,
      });
    }
    if (!res.ok && shouldRetryWithoutQualityScore(res)) {
      const noQualityRow = { ...row };
      delete noQualityRow.quality_score;
      res = await sbQuery({
        method: 'PATCH',
        table: table(),
        query,
        headers: { Prefer: 'return=representation' },
        body: noQualityRow,
      });
    }
    if (!res.ok && shouldRetryWithoutExtraFields(res)) {
      res = await sbQuery({
        method: 'PATCH',
        table: table(),
        query,
        headers: { Prefer: 'return=representation' },
        body: withoutExtraFields(row),
      });
    }
    if (!res.ok && shouldRetryWithoutSplitCategoryColumn(res)) {
      res = await sbQuery({
        method: 'PATCH',
        table: table(),
        query,
        headers: { Prefer: 'return=representation' },
        body: withoutSplitCategory(withoutExtraFields(row)),
      });
    }
    if (!res.ok && shouldRetryWithLegacyCategory(res)) {
      const topicSent = has(input, 'topic') || has(input, 'category');
      const legacyBody = withoutExtraFields({ ...row });
      if (topicSent) legacyBody.category = cleanTopic(input);
      delete legacyBody.topic;
      if (!shouldRetryWithoutFeedback(res) && row.feedback) legacyBody.feedback = row.feedback;
      if (!shouldRetryWithoutPromptId(res) && row.prompt_id) legacyBody.prompt_id = row.prompt_id;
      if (!shouldRetryWithoutQualityScore(res) && row.quality_score) legacyBody.quality_score = row.quality_score;
      res = await sbQuery({
        method: 'PATCH',
        table: table(),
        query,
        headers: { Prefer: 'return=representation' },
        body: await scopedPatchRow(table(), legacyBody, scope),
      });
      if (!res.ok && shouldRetryWithoutFeedback(res)) {
        res = await sbQuery({
          method: 'PATCH',
          table: table(),
          query,
          headers: { Prefer: 'return=representation' },
          body: await scopedPatchRow(table(), topicSent ? { [field]: row[field], category: cleanTopic(input) } : { [field]: row[field] }, scope),
        });
      }
    }
    if (!res.ok) return res;
    const updated = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!updated) return { ok: false, status: 404, error: `${label} not found` };
    return { ok: true, status: 200, data: rowToItem(updated) };
  }

  async function remove(id, scope = null) {
    const itemId = Number(id || 0) || 0;
    if (!itemId) return { ok: false, status: 400, error: 'id is required' };
    const query = await scopedIdQuery(table(), `id=eq.${itemId}&select=*`, scope);
    const res = await sbQuery({
      method: 'DELETE',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
    });
    if (!res.ok) return res;
    const deleted = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!deleted) return { ok: false, status: 404, error: `${label} not found` };
    return { ok: true, status: 200, data: rowToItem(deleted) };
  }

  return {
    list,
    create,
    update,
    remove,
    rowToItem,
  };
}

module.exports = {
  createMessagingTextStore,
};
