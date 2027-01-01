import { NextRequest, NextResponse } from 'next/server';
import { verifyJwt } from '~/lib/verify-jwt';
import { managesRole, platformAudience } from '~/lib/api-base-url';

// The admin role of this environment only: production's does not count on the
// test portal, nor the test one in production.
async function isAdmin(req: NextRequest): Promise<boolean> {
    const claims = await verifyJwt(req);
    return Array.isArray(claims?.roles) && claims.roles.includes(`${platformAudience()}:admin`);
}

const IDP_URL = process.env.AUTH_PRIVASYS_ISSUER || process.env.IDP_ADMIN_URL || '';
const IDP_ADMIN_TOKEN = process.env.IDP_ADMIN_TOKEN || '';

// GET /api/admin/roles?user_id=... — list roles for a user (proxies IdP).
// GET /api/admin/roles?role=... — list the holders of one platform role.
export async function GET(req: NextRequest) {
    if (!(await isAdmin(req))) {
        return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }

    const userId = req.nextUrl.searchParams.get('user_id') || '';
    const role = req.nextUrl.searchParams.get('role') || '';
    if (!userId === !role) {
        return NextResponse.json({ error: 'either user_id or role is required' }, { status: 400 });
    }
    if (role && !role.startsWith(`${platformAudience()}:`)) {
        return NextResponse.json({ error: 'This role belongs to another environment' }, { status: 403 });
    }

    const query = role ? `role=${encodeURIComponent(role)}` : `user_id=${encodeURIComponent(userId)}`;
    const res = await fetch(`${IDP_URL}/admin/roles?${query}`, {
        headers: { Authorization: `Bearer ${IDP_ADMIN_TOKEN}` },
    });
    if (!res.ok) {
        const body = await res.text();
        return NextResponse.json({ error: body }, { status: res.status });
    }
    return NextResponse.json(await res.json());
}

// Grant (POST) or revoke (DELETE) one role.
// Body: { user_id, role }
async function changeRole(req: NextRequest, method: 'POST' | 'DELETE') {
    if (!(await isAdmin(req))) {
        return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const userId = body?.user_id;
    const role = body?.role;
    if (typeof userId !== 'string' || !userId || typeof role !== 'string' || !role) {
        return NextResponse.json({ error: 'user_id and role are required' }, { status: 400 });
    }
    if (!managesRole(role)) {
        return NextResponse.json({ error: 'This role belongs to another environment' }, { status: 403 });
    }

    const res = await fetch(`${IDP_URL}/admin/roles`, {
        method,
        headers: {
            Authorization: `Bearer ${IDP_ADMIN_TOKEN}`,
            'Content-Type': 'application/json',
        },
        // Only the two checked fields: the identity provider matches field
        // names in any case, so a second "Role" would replace the checked one.
        body: JSON.stringify({ user_id: userId, role }),
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({ error: res.statusText }));
        return NextResponse.json(data, { status: res.status });
    }
    return NextResponse.json(await res.json());
}

export async function POST(req: NextRequest) {
    return changeRole(req, 'POST');
}

export async function DELETE(req: NextRequest) {
    return changeRole(req, 'DELETE');
}
