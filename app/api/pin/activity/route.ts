import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseSessionId, setPinActivityCookie, verifyPinUnlock } from '@/lib/pin-session'

// POST /api/pin/activity — หน้าจอเรียกเมื่อผู้ใช้ใช้งานจริง (แตะ/พิมพ์/เลื่อน) เพื่อต่ออายุเวลาใช้งานล่าสุด
// ต่ออายุได้เฉพาะตอนที่ยังปลดล็อกอยู่เท่านั้น (หมดเวลาแล้วปลุกตัวเองกลับไม่ได้) และไม่ออก pin_session ใหม่
// จึงไม่ยืดเพดาน 4 ชม. — route นี้ไม่อยู่ในรายการยกเว้นของ proxy.ts โดยตั้งใจ
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: { session } } = await supabase.auth.getSession()
  const supaSessionId = getSupabaseSessionId(session?.access_token)
  if (!await verifyPinUnlock(name => request.cookies.get(name)?.value, user.id, supaSessionId)) {
    return NextResponse.json({ error: 'PIN required' }, { status: 401 })
  }

  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  await setPinActivityCookie(response.cookies, user.id, supaSessionId)
  return response
}
