import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME } from '@/lib/authCookie';

// Relais de la dictée vocale (28/11/2026) : le jeton de session vit dans le
// cookie httpOnly de l'anapath, illisible côté navigateur ; ce relais le joint
// à l'enregistrement et l'envoie au service « dictée » de la plateforme
// (réseau interne : DICTEE_INTERNE_URL, voir docker-compose du CHU).
const DICTEE = (process.env.DICTEE_INTERNE_URL || '').replace(/\/$/, '');

export async function POST(request: NextRequest) {
  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return NextResponse.json({ message: 'Non authentifié' }, { status: 401 });
  if (!DICTEE) return NextResponse.json({ message: 'Dictée non configurée' }, { status: 404 });
  try {
    const reponse = await fetch(`${DICTEE}/transcrire`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: await request.formData(),
      cache: 'no-store',
    });
    return new NextResponse(await reponse.text(), {
      status: reponse.status,
      headers: { 'Content-Type': reponse.headers.get('content-type') || 'application/json' },
    });
  } catch {
    return NextResponse.json({ message: 'Dictée indisponible' }, { status: 502 });
  }
}
