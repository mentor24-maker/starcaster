'use strict';

const { sendOk, sendErr, parseJsonBody, getUrlObj } = require('./http');
const {
  listMessagingHeadlines,
  createMessagingHeadline,
  updateMessagingHeadline,
  deleteMessagingHeadline
} = require('../lib/messagingHeadlinesStore');
const { importMessagingFormatRows } = require('../lib/messagingImportService');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const {
  listMessagingSubheadings,
  createMessagingSubheading,
  updateMessagingSubheading,
  deleteMessagingSubheading
} = require('../lib/messagingSubheadingsStore');
const {
  listMessagingTaglines,
  createMessagingTagline,
  updateMessagingTagline,
  deleteMessagingTagline
} = require('../lib/messagingTaglinesStore');
const {
  listMessagingPitches,
  createMessagingPitch,
  updateMessagingPitch,
  deleteMessagingPitch
} = require('../lib/messagingPitchesStore');
const {
  listMessagingArticles,
  createMessagingArticle,
  updateMessagingArticle,
  deleteMessagingArticle
} = require('../lib/messagingArticlesStore');
const {
  listMessagingReports,
  createMessagingReport,
  updateMessagingReport,
  deleteMessagingReport
} = require('../lib/messagingReportsStore');
const {
  listMessagingWhitePapers,
  createMessagingWhitePaper,
  updateMessagingWhitePaper,
  deleteMessagingWhitePaper
} = require('../lib/messagingWhitePapersStore');
const {
  listMessagingEbooks,
  createMessagingEbook,
  updateMessagingEbook,
  deleteMessagingEbook
} = require('../lib/messagingEbooksStore');
const {
  listMessagingTweets,
  createMessagingTweet,
  updateMessagingTweet,
  deleteMessagingTweet
} = require('../lib/messagingTweetsStore');
const {
  listMessagingEmails,
  createMessagingEmail,
  updateMessagingEmail,
  deleteMessagingEmail,
} = require('../lib/messagingEmailsStore');
const {
  listMessagingHashtags,
  createMessagingHashtag,
  createMessagingHashtags,
  updateMessagingHashtag,
  deleteMessagingHashtag,
} = require('../lib/messagingHashtagsStore');
const {
  listMessagingPosts,
  createMessagingPost,
  updateMessagingPost,
  deleteMessagingPost,
} = require('../lib/messagingPostsStore');
const {
  listMessagingDescriptions,
  createMessagingDescription,
  updateMessagingDescription,
  deleteMessagingDescription,
} = require('../lib/messagingDescriptionsStore');
const {
  listMessagingTranscripts,
  createMessagingTranscript,
  updateMessagingTranscript,
  deleteMessagingTranscript,
} = require('../lib/messagingTranscriptsStore');
const {
  listMessagingComments,
  createMessagingComment,
  updateMessagingComment,
  deleteMessagingComment,
} = require('../lib/messagingCommentsStore');
const {
  listMessagingCtas,
  createMessagingCta,
  updateMessagingCta,
  deleteMessagingCta,
} = require('../lib/messagingCtasStore');
const {
  listMessagingTopics,
  createMessagingTopic,
  getMessagingTopic,
  updateMessagingTopic,
  deleteMessagingTopic,
} = require('../lib/messagingTopicsStore');
const {
  listMessagingFormats,
  createMessagingFormat,
  updateMessagingFormat,
  deleteMessagingFormat,
} = require('../lib/messagingFormatsStore');
const {
  listMessagingPrompts,
  getMessagingPrompt,
  createMessagingPrompt,
} = require('../lib/messagingPromptsStore');
const {
  listMessagingTags,
  createMessagingTag,
  getMessagingTag,
  updateMessagingTag,
  deleteMessagingTag,
} = require('../lib/messagingTagsStore');
const {
  listMessagingKeywords,
  createMessagingKeyword,
  updateMessagingKeyword,
  deleteMessagingKeyword,
} = require('../lib/messagingKeywordsStore');
const { generateMessagingContentSuggestions, generateMessagingTopicSuggestions, prepareMessagingContentPrompt } = require('../lib/messagingContentSuggestions');
const { listContentItems, WEB_PAGES_FORMAT } = require('../lib/contentItemsStore');
const { syncAllWebPageContentItems } = require('../lib/webPageContentSync');
const { rollupWebPageContent } = require('../lib/webPageContentRollup');
const { requestProjectScope } = require('../lib/requestProjectScope');

const FORMAT_IMPORT_PATH_RE = /^\/api\/messaging\/([a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*)\/import\/?$/;

function isValidHttpUrl(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  try {
    const u = new URL(text);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isMessagingFormatImportPath(pathname) {
  return FORMAT_IMPORT_PATH_RE.test(String(pathname || '').trim());
}

async function handleFormatImport(req, res, pathname, requestMethod) {
  const formatImportMatch = String(pathname || '').match(FORMAT_IMPORT_PATH_RE);
  if (!formatImportMatch || requestMethod !== 'POST') return false;

  const scope = requestProjectScope(req);
  if (!String(scope?.projectId || '').trim()) {
    sendErr(res, 400, 'Select a project before importing', { code: 'PROJECT_REQUIRED' });
    return true;
  }

  const slug = decodeURIComponent(formatImportMatch[1] || '').trim().toLowerCase();
  const body = await parseJsonBody(req);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) {
    sendErr(res, 400, 'No data to import', { code: 'VALIDATION_ERROR' });
    return true;
  }

  const result = await importMessagingFormatRows(slug, rows, scope);
  if (!result.ok) {
    sendErr(res, result.status || 400, result.error, { code: 'VALIDATION_ERROR' });
    return true;
  }
  sendOk(res, 201, result, { count: result.imported, imported: result.imported, errors: result.errors });
  return true;
}

async function handleSimpleTextResource(req, res, pathname, requestMethod, options) {
  const {
    path,
    field,
    singularKey,
    pluralKey,
    listFn,
    createFn,
    updateFn,
    deleteFn,
    limit = 5000,
  } = options || {};
  const scope = requestProjectScope(req);

  if (pathname === path && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const result = await listFn(Number(urlObj.searchParams.get('limit') || limit), scope);
    if (!result.ok) {
      sendErr(res, result.status || 500, result.error);
      return true;
    }
    const items = result.data || [];
    sendOk(res, 200, items, { [pluralKey]: items }, { total: items.length });
    return true;
  }

  if (pathname === path && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const value = String(body?.[field] || '').trim();
    if (!value) {
      sendErr(res, 400, `${field} is required`, { code: 'VALIDATION_ERROR' });
      return true;
    }
    const result = await createFn(body || {}, scope);
    if (!result.ok) {
      sendErr(res, result.status || 500, result.error);
      return true;
    }
    sendOk(res, 201, result.data, { [singularKey]: result.data });
    return true;
  }

  const itemIdMatch = String(pathname || '').match(new RegExp(`^${path.replace(/\//g, '\\/')}/(\\d+)/?$`));
  if (itemIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(itemIdMatch[1]);
    const body = await parseJsonBody(req);
    const value = String(body?.[field] || '').trim();
    if (!value) {
      sendErr(res, 400, `${field} is required`, { code: 'VALIDATION_ERROR' });
      return true;
    }
    const result = await updateFn(id, body || {}, scope);
    if (!result.ok) {
      sendErr(res, result.status || 500, result.error);
      return true;
    }
    sendOk(res, 200, result.data, { [singularKey]: result.data });
    return true;
  }

  if (itemIdMatch && requestMethod === 'DELETE') {
    const id = Number(itemIdMatch[1]);
    const result = await deleteFn(id, scope);
    if (!result.ok) {
      sendErr(res, result.status || 500, result.error);
      return true;
    }
    sendOk(res, 200, result.data, { [singularKey]: result.data });
    return true;
  }

  return false;
}

async function handle(req, res, pathname, method) {
  const requestMethod = String(method || '').toUpperCase();
  const scope = requestProjectScope(req);

  if (await handleFormatImport(req, res, pathname, requestMethod)) return true;

  if (pathname === '/api/messaging/content-suggestions' && requestMethod === 'POST') {
    if (checkEndpointLimit(req, res, 'ai.suggestions')) return true;
    const body = await parseJsonBody(req);
    const format = String(body?.format || '').trim();
    if (!format) return sendErr(res, 400, 'format is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await generateMessagingContentSuggestions(body || {}, scope);
    if (!result.ok) {
      return sendErr(
        res,
        result.status || 500,
        result.error || 'Could not generate messaging content suggestions',
        { code: 'MESSAGING_CONTENT_SUGGESTIONS_FAILED' }
      ), true;
    }
    return sendOk(res, 200, result.data, result.data), true;
  }

  if (pathname === '/api/messaging/prompts' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const result = await listMessagingPrompts(Number(urlObj.searchParams.get('limit') || 200), scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const prompts = result.data || [];
    return sendOk(res, 200, prompts, { prompts }, { total: prompts.length }), true;
  }

  if (pathname === '/api/messaging/prompts' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const prepared = await prepareMessagingContentPrompt(body || {}, scope);
    if (!prepared.ok) {
      return sendErr(res, prepared.status || 500, prepared.error || 'Could not prepare messaging prompt', { code: 'MESSAGING_PROMPT_PREPARE_FAILED' }), true;
    }
    const result = await createMessagingPrompt(prepared.data || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { prompt: result.data, prepared_prompt: prepared.data }), true;
  }

  const promptMatch = pathname.match(/^\/api\/messaging\/prompts\/(\d+)\/?$/);
  if (promptMatch && requestMethod === 'GET') {
    const result = await getMessagingPrompt(Number(promptMatch[1]), scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { prompt: result.data }), true;
  }

  if (pathname === '/api/messaging/topic-suggestions' && requestMethod === 'POST') {
    if (checkEndpointLimit(req, res, 'ai.suggestions')) return true;
    const body = await parseJsonBody(req);
    const result = await generateMessagingTopicSuggestions(body || {}, scope);
    if (!result.ok) {
      return sendErr(
        res,
        result.status || 500,
        result.error || 'Could not generate messaging topic suggestions',
        { code: 'MESSAGING_TOPIC_SUGGESTIONS_FAILED' }
      ), true;
    }
    return sendOk(res, 200, result.data, result.data), true;
  }

  if (pathname === '/api/messaging/headlines' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingHeadlines(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const headlines = result.data || [];
    return sendOk(res, 200, headlines, { headlines }, { total: headlines.length }), true;
  }

  if (pathname === '/api/messaging/headlines' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const headline = String(body?.headline || '').trim();
    if (!headline) return sendErr(res, 400, 'headline is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingHeadline(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { headline: result.data }), true;
  }

  const headlineIdMatch = String(pathname || '').match(/^\/api\/messaging\/headlines\/(\d+)\/?$/);
  if (headlineIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(headlineIdMatch[1]);
    const body = await parseJsonBody(req);
    const headline = String(body?.headline || '').trim();
    if (!headline) return sendErr(res, 400, 'headline is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingHeadline(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { headline: result.data }), true;
  }

  if (headlineIdMatch && requestMethod === 'DELETE') {
    const id = Number(headlineIdMatch[1]);
    const result = await deleteMessagingHeadline(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { headline: result.data }), true;
  }

  if (pathname === '/api/messaging/subheadings' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingSubheadings(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const subheadings = result.data || [];
    return sendOk(res, 200, subheadings, { subheadings }, { total: subheadings.length }), true;
  }

  if (pathname === '/api/messaging/subheadings' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const subheading = String(body?.subheading || '').trim();
    if (!subheading) return sendErr(res, 400, 'subheading is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingSubheading(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { subheading: result.data }), true;
  }

  const subheadingIdMatch = String(pathname || '').match(/^\/api\/messaging\/subheadings\/(\d+)\/?$/);
  if (subheadingIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(subheadingIdMatch[1]);
    const body = await parseJsonBody(req);
    const subheading = String(body?.subheading || '').trim();
    if (!subheading) return sendErr(res, 400, 'subheading is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingSubheading(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { subheading: result.data }), true;
  }

  if (subheadingIdMatch && requestMethod === 'DELETE') {
    const id = Number(subheadingIdMatch[1]);
    const result = await deleteMessagingSubheading(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { subheading: result.data }), true;
  }

  if (pathname === '/api/messaging/taglines' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingTaglines(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const taglines = result.data || [];
    return sendOk(res, 200, taglines, { taglines }, { total: taglines.length }), true;
  }

  if (pathname === '/api/messaging/taglines' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const tagline = String(body?.tagline || '').trim();
    if (!tagline) return sendErr(res, 400, 'tagline is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingTagline(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { tagline: result.data }), true;
  }

  const taglineIdMatch = String(pathname || '').match(/^\/api\/messaging\/taglines\/(\d+)\/?$/);
  if (taglineIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(taglineIdMatch[1]);
    const body = await parseJsonBody(req);
    const tagline = String(body?.tagline || '').trim();
    if (!tagline) return sendErr(res, 400, 'tagline is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingTagline(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tagline: result.data }), true;
  }

  if (taglineIdMatch && requestMethod === 'DELETE') {
    const id = Number(taglineIdMatch[1]);
    const result = await deleteMessagingTagline(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tagline: result.data }), true;
  }

  if (pathname === '/api/messaging/pitches' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingPitches(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const pitches = result.data || [];
    return sendOk(res, 200, pitches, { pitches }, { total: pitches.length }), true;
  }

  if (pathname === '/api/messaging/pitches' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const pitch = String(body?.pitch || '').trim();
    if (!pitch) return sendErr(res, 400, 'pitch is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingPitch(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { pitch: result.data }), true;
  }

  const pitchIdMatch = String(pathname || '').match(/^\/api\/messaging\/pitches\/(\d+)\/?$/);
  if (pitchIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(pitchIdMatch[1]);
    const body = await parseJsonBody(req);
    const pitch = String(body?.pitch || '').trim();
    if (!pitch) return sendErr(res, 400, 'pitch is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingPitch(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { pitch: result.data }), true;
  }

  if (pitchIdMatch && requestMethod === 'DELETE') {
    const id = Number(pitchIdMatch[1]);
    const result = await deleteMessagingPitch(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { pitch: result.data }), true;
  }

  if (pathname === '/api/messaging/articles' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 200);
    const result = await listMessagingArticles(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const articles = result.data || [];
    return sendOk(res, 200, articles, { articles }, { total: articles.length }), true;
  }

  if (pathname === '/api/messaging/articles' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (!isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await createMessagingArticle(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { article: result.data }), true;
  }

  const articleIdMatch = String(pathname || '').match(/^\/api\/messaging\/articles\/(\d+)\/?$/);
  if (articleIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(articleIdMatch[1]);
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (!isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await updateMessagingArticle(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { article: result.data }), true;
  }

  if (articleIdMatch && requestMethod === 'DELETE') {
    const id = Number(articleIdMatch[1]);
    const result = await deleteMessagingArticle(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { article: result.data }), true;
  }

  if (pathname === '/api/messaging/reports' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 200);
    const result = await listMessagingReports(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const reports = result.data || [];
    return sendOk(res, 200, reports, { reports }, { total: reports.length }), true;
  }

  if (pathname === '/api/messaging/reports' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const pdfDataUrl = String(body?.pdf_data_url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (url && !isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (!url && !pdfDataUrl) return sendErr(res, 400, 'provide a URL or upload a PDF', { code: 'VALIDATION_ERROR' }), true;
    if (pdfDataUrl && !/^data:application\/pdf(?:;charset=[^;,]+)?;base64,/i.test(pdfDataUrl)) {
      return sendErr(res, 400, 'uploaded file must be a PDF', { code: 'VALIDATION_ERROR' }), true;
    }
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await createMessagingReport(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { report: result.data }), true;
  }

  const reportIdMatch = String(pathname || '').match(/^\/api\/messaging\/reports\/(\d+)\/?$/);
  if (reportIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(reportIdMatch[1]);
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const pdfDataUrl = String(body?.pdf_data_url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (url && !isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (!url && !pdfDataUrl) return sendErr(res, 400, 'provide a URL or upload a PDF', { code: 'VALIDATION_ERROR' }), true;
    if (pdfDataUrl && !/^data:application\/pdf(?:;charset=[^;,]+)?;base64,/i.test(pdfDataUrl)) {
      return sendErr(res, 400, 'uploaded file must be a PDF', { code: 'VALIDATION_ERROR' }), true;
    }
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await updateMessagingReport(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { report: result.data }), true;
  }

  if (reportIdMatch && requestMethod === 'DELETE') {
    const id = Number(reportIdMatch[1]);
    const result = await deleteMessagingReport(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { report: result.data }), true;
  }

  if (pathname === '/api/messaging/white-papers' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 200);
    const result = await listMessagingWhitePapers(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const whitePapers = result.data || [];
    return sendOk(res, 200, whitePapers, { whitePapers }, { total: whitePapers.length }), true;
  }

  if (pathname === '/api/messaging/white-papers' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const pdfDataUrl = String(body?.pdf_data_url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (url && !isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (!url && !pdfDataUrl) return sendErr(res, 400, 'provide a URL or upload a PDF', { code: 'VALIDATION_ERROR' }), true;
    if (pdfDataUrl && !/^data:application\/pdf(?:;charset=[^;,]+)?;base64,/i.test(pdfDataUrl)) {
      return sendErr(res, 400, 'uploaded file must be a PDF', { code: 'VALIDATION_ERROR' }), true;
    }
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await createMessagingWhitePaper(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { whitePaper: result.data }), true;
  }

  const whitePaperIdMatch = String(pathname || '').match(/^\/api\/messaging\/white-papers\/(\d+)\/?$/);
  if (whitePaperIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(whitePaperIdMatch[1]);
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const pdfDataUrl = String(body?.pdf_data_url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (url && !isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (!url && !pdfDataUrl) return sendErr(res, 400, 'provide a URL or upload a PDF', { code: 'VALIDATION_ERROR' }), true;
    if (pdfDataUrl && !/^data:application\/pdf(?:;charset=[^;,]+)?;base64,/i.test(pdfDataUrl)) {
      return sendErr(res, 400, 'uploaded file must be a PDF', { code: 'VALIDATION_ERROR' }), true;
    }
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await updateMessagingWhitePaper(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { whitePaper: result.data }), true;
  }

  if (whitePaperIdMatch && requestMethod === 'DELETE') {
    const id = Number(whitePaperIdMatch[1]);
    const result = await deleteMessagingWhitePaper(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { whitePaper: result.data }), true;
  }

  if (pathname === '/api/messaging/ebooks' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 200);
    const result = await listMessagingEbooks(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const ebooks = result.data || [];
    return sendOk(res, 200, ebooks, { ebooks }, { total: ebooks.length }), true;
  }

  if (pathname === '/api/messaging/ebooks' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const pdfDataUrl = String(body?.pdf_data_url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (url && !isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (!url && !pdfDataUrl) return sendErr(res, 400, 'provide a URL or upload a PDF', { code: 'VALIDATION_ERROR' }), true;
    if (pdfDataUrl && !/^data:application\/pdf(?:;charset=[^;,]+)?;base64,/i.test(pdfDataUrl)) {
      return sendErr(res, 400, 'uploaded file must be a PDF', { code: 'VALIDATION_ERROR' }), true;
    }
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await createMessagingEbook(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { ebook: result.data }), true;
  }

  const ebookIdMatch = String(pathname || '').match(/^\/api\/messaging\/ebooks\/(\d+)\/?$/);
  if (ebookIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(ebookIdMatch[1]);
    const body = await parseJsonBody(req);
    const title = String(body?.title || '').trim();
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    const pdfDataUrl = String(body?.pdf_data_url || '').trim();
    const publishDate = String(body?.publish_date || '').trim();

    if (!title) return sendErr(res, 400, 'title is required', { code: 'VALIDATION_ERROR' }), true;
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (url && !isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    if (!url && !pdfDataUrl) return sendErr(res, 400, 'provide a URL or upload a PDF', { code: 'VALIDATION_ERROR' }), true;
    if (pdfDataUrl && !/^data:application\/pdf(?:;charset=[^;,]+)?;base64,/i.test(pdfDataUrl)) {
      return sendErr(res, 400, 'uploaded file must be a PDF', { code: 'VALIDATION_ERROR' }), true;
    }
    if (publishDate && Number.isNaN(new Date(publishDate).getTime())) {
      return sendErr(res, 400, 'publish_date must be a valid date', { code: 'VALIDATION_ERROR' }), true;
    }

    const result = await updateMessagingEbook(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { ebook: result.data }), true;
  }

  if (ebookIdMatch && requestMethod === 'DELETE') {
    const id = Number(ebookIdMatch[1]);
    const result = await deleteMessagingEbook(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { ebook: result.data }), true;
  }

  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/emails',
    field: 'email',
    singularKey: 'email',
    pluralKey: 'emails',
    listFn: listMessagingEmails,
    createFn: createMessagingEmail,
    updateFn: updateMessagingEmail,
    deleteFn: deleteMessagingEmail,
  })) return true;

  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/tweets',
    field: 'content',
    singularKey: 'tweet',
    pluralKey: 'tweets',
    listFn: listMessagingTweets,
    createFn: createMessagingTweet,
    updateFn: updateMessagingTweet,
    deleteFn: deleteMessagingTweet,
    limit: 5000,
  })) return true;

  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/descriptions',
    field: 'description',
    singularKey: 'description',
    pluralKey: 'descriptions',
    listFn: listMessagingDescriptions,
    createFn: createMessagingDescription,
    updateFn: updateMessagingDescription,
    deleteFn: deleteMessagingDescription,
  })) return true;

  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/transcripts',
    field: 'transcript',
    singularKey: 'transcript',
    pluralKey: 'transcripts',
    listFn: listMessagingTranscripts,
    createFn: createMessagingTranscript,
    updateFn: updateMessagingTranscript,
    deleteFn: deleteMessagingTranscript,
  })) return true;

  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/keywords',
    field: 'keyword',
    singularKey: 'keyword',
    pluralKey: 'keywords',
    listFn: listMessagingKeywords,
    createFn: createMessagingKeyword,
    updateFn: updateMessagingKeyword,
    deleteFn: deleteMessagingKeyword,
  })) return true;

  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/comments',
    field: 'comment',
    singularKey: 'comment',
    pluralKey: 'comments',
    listFn: listMessagingComments,
    createFn: createMessagingComment,
    updateFn: updateMessagingComment,
    deleteFn: deleteMessagingComment,
  })) return true;


  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/ctas',
    field: 'cta',
    singularKey: 'cta',
    pluralKey: 'ctas',
    listFn: listMessagingCtas,
    createFn: createMessagingCta,
    updateFn: updateMessagingCta,
    deleteFn: deleteMessagingCta,
  })) return true;

  if (pathname === '/api/messaging/tweets' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 200);
    const result = await listMessagingTweets(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const tweets = result.data || [];
    return sendOk(res, 200, tweets, { tweets }, { total: tweets.length }), true;
  }

  if (pathname === '/api/messaging/tweets' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (!isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingTweet(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { tweet: result.data }), true;
  }

  const tweetIdMatch = String(pathname || '').match(/^\/api\/messaging\/tweets\/(\d+)\/?$/);
  if (tweetIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(tweetIdMatch[1]);
    const body = await parseJsonBody(req);
    const content = String(body?.content || '').trim();
    const url = String(body?.url || '').trim();
    if (!content) return sendErr(res, 400, 'content is required', { code: 'VALIDATION_ERROR' }), true;
    if (!isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingTweet(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tweet: result.data }), true;
  }

  if (tweetIdMatch && requestMethod === 'DELETE') {
    const id = Number(tweetIdMatch[1]);
    const result = await deleteMessagingTweet(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tweet: result.data }), true;
  }

  if (pathname === '/api/messaging/posts' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 200);
    const result = await listMessagingPosts(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const posts = result.data || [];
    return sendOk(res, 200, posts, { posts }, { total: posts.length }), true;
  }

  if (pathname === '/api/messaging/posts' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const post = String(body?.post || '').trim();
    const url = String(body?.url || '').trim();
    if (!post) return sendErr(res, 400, 'post is required', { code: 'VALIDATION_ERROR' }), true;
    if (!isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingPost(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { post: result.data }), true;
  }

  const postIdMatch = String(pathname || '').match(/^\/api\/messaging\/posts\/(\d+)\/?$/);
  if (postIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(postIdMatch[1]);
    const body = await parseJsonBody(req);
    const post = String(body?.post || '').trim();
    const url = String(body?.url || '').trim();
    if (!post) return sendErr(res, 400, 'post is required', { code: 'VALIDATION_ERROR' }), true;
    if (!isValidHttpUrl(url)) return sendErr(res, 400, 'url must be a valid http(s) URL', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingPost(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { post: result.data }), true;
  }

  if (postIdMatch && requestMethod === 'DELETE') {
    const id = Number(postIdMatch[1]);
    const result = await deleteMessagingPost(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { post: result.data }), true;
  }

  if (pathname === '/api/messaging/hashtags' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingHashtags(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const hashtags = result.data || [];
    return sendOk(res, 200, hashtags, { hashtags }, { total: hashtags.length }), true;
  }

  if (pathname === '/api/messaging/hashtags' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const hashtags = Array.isArray(body?.hashtags) ? body.hashtags : [];
    const singleHashtag = String(body?.hashtag || '').trim();

    // Single-tag create (e.g. Acquire → Web → Save Selected) — no campaign required.
    if (!hashtags.length && singleHashtag) {
      const result = await createMessagingHashtag(body || {}, scope);
      if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
      return sendOk(res, 201, result.data, { hashtag: result.data }), true;
    }

    if (!hashtags.length) return sendErr(res, 400, 'At least one hashtag is required', { code: 'VALIDATION_ERROR' }), true;
    const campaignId = Number(body?.campaign_id || 0) || 0;
    if (!campaignId) return sendErr(res, 400, 'campaign_id is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingHashtags(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { hashtags: result.data }, { total: result.data.length }), true;
  }

  // handleSimpleTextResource for hashtags placed AFTER the dedicated GET/POST
  // handlers above so that bulk creation with campaign_id is handled first.
  // This block only catches PATCH/PUT/DELETE for /api/messaging/hashtags/:id.
  if (await handleSimpleTextResource(req, res, pathname, requestMethod, {
    path: '/api/messaging/hashtags',
    field: 'hashtag',
    singularKey: 'hashtag',
    pluralKey: 'hashtags',
    listFn: listMessagingHashtags,
    createFn: createMessagingHashtag,
    updateFn: updateMessagingHashtag,
    deleteFn: deleteMessagingHashtag,
  })) return true;

  if (pathname === '/api/messaging/web-pages/rollup' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await rollupWebPageContent(scope, { limit });
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load web pages'), true;
    return sendOk(res, 200, result.data, result.data), true;
  }

  if (pathname === '/api/messaging/content-items/sync-web-pages' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const result = await syncAllWebPageContentItems(scope, { limit: body?.limit });
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not sync web pages'), true;
    return sendOk(res, 200, result.data, result.data), true;
  }

  if (pathname === '/api/messaging/content-items' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const format = String(urlObj.searchParams.get('format') || WEB_PAGES_FORMAT).trim();
    const result = await listContentItems(limit, scope, { format });
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const items = result.data || [];
    return sendOk(res, 200, items, { items }, { total: items.length }), true;
  }

  if (pathname === '/api/messaging/formats' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingFormats(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const formats = result.data || [];
    return sendOk(res, 200, formats, { formats }, { total: formats.length }), true;
  }

  if (pathname === '/api/messaging/formats' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const format = String(body?.format || body?.content_type_name || '').trim();
    const family = String(body?.family || '').trim();
    if (!format) return sendErr(res, 400, 'format is required', { code: 'VALIDATION_ERROR' }), true;
    if (!family) return sendErr(res, 400, 'family is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingFormat(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { format: result.data }), true;
  }

  const messagingFormatIdMatch = String(pathname || '').match(/^\/api\/messaging\/formats\/(\d+)\/?$/);
  if (messagingFormatIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(messagingFormatIdMatch[1]);
    const body = await parseJsonBody(req);
    const format = String(body?.format || body?.content_type_name || '').trim();
    const family = String(body?.family || '').trim();
    if (!format) return sendErr(res, 400, 'format is required', { code: 'VALIDATION_ERROR' }), true;
    if (!family) return sendErr(res, 400, 'family is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingFormat(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { format: result.data }), true;
  }

  if (messagingFormatIdMatch && requestMethod === 'DELETE') {
    const id = Number(messagingFormatIdMatch[1]);
    const result = await deleteMessagingFormat(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { format: result.data }), true;
  }

  if ((pathname === '/api/messaging/topics' || pathname === '/api/messaging/categories') && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingTopics(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const topics = result.data || [];
    return sendOk(res, 200, topics, { topics, categories: topics }, { total: topics.length }), true;
  }

  if ((pathname === '/api/messaging/topics' || pathname === '/api/messaging/categories') && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const topic = String(body?.topic || body?.category || '').trim();
    if (!topic) return sendErr(res, 400, 'topic is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingTopic({ topic }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { topic: result.data, category: result.data }), true;
  }

  const messagingTopicIdMatch = String(pathname || '').match(/^\/api\/messaging\/(?:topics|categories)\/(\d+)\/?$/);
  if (messagingTopicIdMatch && requestMethod === 'GET') {
    const id = Number(messagingTopicIdMatch[1]);
    const result = await getMessagingTopic(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { topic: result.data, category: result.data }), true;
  }

  if (messagingTopicIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(messagingTopicIdMatch[1]);
    const body = await parseJsonBody(req);
    const topic = String(body?.topic || body?.category || '').trim();
    if (!topic) return sendErr(res, 400, 'topic is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateMessagingTopic(id, { topic }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { topic: result.data, category: result.data }), true;
  }

  if (messagingTopicIdMatch && requestMethod === 'DELETE') {
    const id = Number(messagingTopicIdMatch[1]);
    const result = await deleteMessagingTopic(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { topic: result.data, category: result.data }), true;
  }

  if (pathname === '/api/messaging/tags' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const limit = Number(urlObj.searchParams.get('limit') || 5000);
    const result = await listMessagingTags(limit, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const tags = result.data || [];
    return sendOk(res, 200, tags, { tags }, { total: tags.length }), true;
  }

  if (pathname === '/api/messaging/tags' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const tag = String(body?.tag || '').trim();
    if (!tag) return sendErr(res, 400, 'tag is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createMessagingTag(body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 201, result.data, { tag: result.data }), true;
  }

  const messagingTagIdMatch = String(pathname || '').match(/^\/api\/messaging\/tags\/(\d+)\/?$/);
  if (messagingTagIdMatch && requestMethod === 'GET') {
    const id = Number(messagingTagIdMatch[1]);
    const result = await getMessagingTag(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tag: result.data }), true;
  }

  if (messagingTagIdMatch && (requestMethod === 'PATCH' || requestMethod === 'PUT')) {
    const id = Number(messagingTagIdMatch[1]);
    const body = await parseJsonBody(req);
    const result = await updateMessagingTag(id, body || {}, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tag: result.data }), true;
  }

  if (messagingTagIdMatch && requestMethod === 'DELETE') {
    const id = Number(messagingTagIdMatch[1]);
    const result = await deleteMessagingTag(id, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { tag: result.data }), true;
  }

  return false;
}

const manifest = {
  id: 'messaging',
  label: 'Messaging',
  prefixes: ['/api/messaging'],
};

module.exports = {
  handle,
  handleFormatImport,
  isMessagingFormatImportPath,
  manifest,
};
