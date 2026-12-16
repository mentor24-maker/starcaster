'use strict';

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { listUsers, getUserById, createUser, updateUser, deleteUser, deleteSessionsForUser } = require('../lib/authStore');
const { logActivity } = require('../lib/activityLog');
const { isPlatformAdmin } = require('../lib/platformRole');

const ROLES = ['owner', 'admin', 'user'];

function actorIsOwner(req) {
  return String(req?.authUser?.role || '').trim().toLowerCase() === 'owner';
}

async function countOwners() {
  const all = await listUsers();
  if (!all.ok) return { ok: false, status: all.status || 500, error: all.error };
  return { ok: true, count: all.data.filter((u) => String(u.role || '').toLowerCase() === 'owner').length };
}

async function handle(req, res, pathname, method) {
  if (!pathname.startsWith('/api/admin/platform-users')) return false;

  if (!isPlatformAdmin(req)) {
    return sendErr(res, 403, 'Forbidden: owner or admin role required', { code: 'FORBIDDEN' }), true;
  }

  if (pathname === '/api/admin/platform-users' && method === 'GET') {
    const result = await listUsers();
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { users: result.data }, { total: result.data.length }), true;
  }

  if (pathname === '/api/admin/platform-users' && method === 'POST') {
    const body = await parseJsonBody(req);
    const result = await createUser({
      email: String(body.email || '').trim(),
      password: String(body.password || '').trim(),
      name: String(body.name || '').trim(),
    });
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    logActivity({ action: 'admin_user.created', entityType: 'admin_user', entityId: result.data.id, summary: `Admin user created: ${result.data.email}` });
    return sendOk(res, 201, result.data, { user: result.data }), true;
  }

  const userMatch = pathname.match(/^\/api\/admin\/platform-users\/([^/]+)$/);

  if (userMatch && method === 'GET') {
    const id = decodeURIComponent(userMatch[1]);
    const result = await getUserById(id);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { user: result.data }), true;
  }

  if (userMatch && method === 'PUT') {
    const id = decodeURIComponent(userMatch[1]);
    const body = await parseJsonBody(req);
    const patch = {};
    if (body.name !== undefined) patch.name = String(body.name || '').trim();
    if (body.role !== undefined) patch.role = String(body.role || '').trim().toLowerCase();
    if (patch.role !== undefined && !ROLES.includes(patch.role)) {
      return sendErr(res, 400, 'Role must be owner, admin or user', { code: 'BAD_ROLE' }), true;
    }
    const target = await getUserById(id);
    if (!target.ok) return sendErr(res, target.status || 500, target.error), true;
    const targetIsOwner = String(target.data.role || '').toLowerCase() === 'owner';
    if (!actorIsOwner(req)) {
      if (patch.role === 'owner') {
        return sendErr(res, 403, 'Only an owner can grant the owner role', { code: 'OWNER_ONLY' }), true;
      }
      if (targetIsOwner) {
        return sendErr(res, 403, 'Only an owner can change an owner', { code: 'OWNER_ONLY' }), true;
      }
    }
    if (targetIsOwner && patch.role !== undefined && patch.role !== 'owner') {
      const owners = await countOwners();
      if (!owners.ok) return sendErr(res, owners.status, owners.error), true;
      if (owners.count <= 1) {
        return sendErr(res, 400, 'Cannot remove the last owner', { code: 'LAST_OWNER' }), true;
      }
    }
    const result = await updateUser(id, patch);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    logActivity({ action: 'admin_user.updated', entityType: 'admin_user', entityId: id, summary: `Admin user updated: ${result.data.email}` });
    return sendOk(res, 200, result.data, { user: result.data }), true;
  }

  if (userMatch && method === 'DELETE') {
    const id = decodeURIComponent(userMatch[1]);
    if (id === String(req?.authUser?.id || '').trim()) {
      return sendErr(res, 400, 'Cannot delete your own account', { code: 'SELF_DELETE' }), true;
    }
    const target = await getUserById(id);
    if (!target.ok) return sendErr(res, target.status || 500, target.error), true;
    if (String(target.data.role || '').toLowerCase() === 'owner') {
      if (!actorIsOwner(req)) {
        return sendErr(res, 403, 'Only an owner can delete an owner', { code: 'OWNER_ONLY' }), true;
      }
      const owners = await countOwners();
      if (!owners.ok) return sendErr(res, owners.status, owners.error), true;
      if (owners.count <= 1) {
        return sendErr(res, 400, 'Cannot delete the last owner', { code: 'LAST_OWNER' }), true;
      }
    }
    // End every sign-in first: if the account delete then failed, the person
    // is signed out rather than left with a live session on a half-removed account.
    const ended = await deleteSessionsForUser(id);
    if (!ended.ok) return sendErr(res, ended.status || 500, ended.error), true;
    const result = await deleteUser(id);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    logActivity({ action: 'admin_user.deleted', entityType: 'admin_user', entityId: id, summary: `Admin user deleted: ${id}` });
    return sendOk(res, 200, { deleted: true, id }, { deleted: true }), true;
  }

  return false;
}

const manifest = {
  id: 'admin',
  label: 'Admin',
  prefixes: ['/api/admin/platform-users'],
};

module.exports = { handle, manifest };
