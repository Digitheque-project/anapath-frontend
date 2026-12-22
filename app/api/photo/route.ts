import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME } from '@/lib/authCookie';

// Photo de profil du compte commun (22/12/2026) : la même dans tous les modules
// et dans la messagerie. Le jeton vit dans le cookie httpOnly de l'anapath,
// d'où ce relais vers PUT /users/moi/photo de la passerelle.
const GATEWAY_URL = (process.env.NEXT_PUBLIC_GATEWAY_URL || '').replace(/\/$/, '');
const MAX_PHOTO_OCTETS = 2 * 1024 * 1024;
const TYPES_PHOTO = ['image/jpeg', 'image/png', 'image/webp'];

export async function PUT(request: NextRequest) {
  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
  if (!GATEWAY_URL) return NextResponse.json({ error: 'Passerelle non configurée' }, { status: 500 });

  const form = await request.formData().catch(() => null);
  const photo = form?.get('photo');
  if (!(photo instanceof Blob)) return NextResponse.json({ error: 'Photo manquante' }, { status: 400 });
  if (!TYPES_PHOTO.includes(photo.type)) {
    return NextResponse.json({ error: 'Photo en JPEG, PNG ou WebP uniquement' }, { status: 400 });
  }
  if (photo.size > MAX_PHOTO_OCTETS) {
    return NextResponse.json({ error: 'Image trop lourde (2 Mo au plus)' }, { status: 413 });
  }

  const envoi = new FormData();
  envoi.append('photo', photo, 'photo.jpg');
  try {
    const reponse = await fetch(`${GATEWAY_URL}/users/moi/photo`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: envoi,
    });
    const corps = await reponse.json().catch(() => ({}));
    if (!reponse.ok) {
      return NextResponse.json({ error: corps?.message || `Erreur ${reponse.status}` }, { status: reponse.status });
    }
    return NextResponse.json(corps);
  } catch {
    return NextResponse.json({ error: 'Passerelle indisponible' }, { status: 502 });
  }
}
