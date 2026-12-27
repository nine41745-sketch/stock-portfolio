import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import PinGate from '@/components/auth/PinGate'

export const dynamic = 'force-dynamic'

// หน้า PIN Lock — แสดงหลัง Gmail/Supabase login สำเร็จแต่ยังไม่ผ่าน PIN (หรือยังไม่เคยตั้ง PIN)
// ไม่ fetch holdings/ข้อมูลส่วนตัวใดๆ ในหน้านี้เลย (ต่างจาก app/dashboard/page.tsx) — ปลอดภัยให้ render
// ได้แม้ PIN ยังไม่ unlock เพราะไม่มีข้อมูลอะไรให้หลุด
export default async function PinPage({ searchParams }: { searchParams: Promise<{ logout?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { logout } = await searchParams

  // v1.43.5: พื้นหลังโทน slate เข้ม + แสงจางหลังการ์ด; ไอคอนเป็น SVG (ไม่มี icon library ในโปรเจกต์)
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 px-4 py-10">
      <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 h-[36rem] w-[36rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(14,165,233,0.16)_0%,rgba(99,102,241,0.08)_35%,transparent_70%)]" />
      <div className="relative w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-sky-400 shadow-lg shadow-sky-500/10" data-testid="pin-brand-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 3v16a2 2 0 0 0 2 2h16" />
              <path d="m7 14 4-4 3 3 6-6" />
              <path d="M16 7h4v4" />
            </svg>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">ระบบจัดการหุ้น</h1>
          <p className="mt-1.5 text-sm text-slate-400">ยืนยันตัวตนด้วย PIN เพื่อเข้าพอร์ต</p>
        </div>
        {logout === 'failed' && (
          <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-center text-xs text-red-300">
            ออกจากระบบไม่สำเร็จ บัญชียังเข้าสู่ระบบอยู่ กรุณาลองออกจากระบบอีกครั้ง
          </p>
        )}
        <PinGate userEmail={user.email ?? ''} />
      </div>
    </div>
  )
}
