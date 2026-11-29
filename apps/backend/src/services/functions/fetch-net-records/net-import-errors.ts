import type { SupportedLocale } from '@gekichumai/api-contract'
import { ORPCError } from '@orpc/server'
import { NetImportError, NetRequestError } from '../../../lib/functions/client'

// The typed failures of `POST /io/import/maimai-net` (gekichumai/dxrating-ios#242).
//
// Before this, every failure of the route was a bare 500 "Internal Server Error": the owner met it as an alert in
// the iOS app at 5:26 JST, during maimai NET's daily maintenance, and a wrong password got the same answer. Each
// maimai NET failure now has its HTTP status and a stable `data.reason`, and a `message` in the language of the
// request's Accept-Language: iOS 0.4.0 and 0.5.0 show the message as it is, so it has to be a sentence a player can
// act on. Newer apps read `data.reason` and word it themselves.
//
// | reason                | status | when                                                          |
// | --------------------- | ------ | ------------------------------------------------------------- |
// | NET_MAINTENANCE       | 503    | maimai NET or the SEGA ID login shows its maintenance page    |
// | INVALID_CREDENTIALS   | 400    | SEGA refused the SEGA ID or password                          |
// | AIME_CARD_UNAVAILABLE | 422    | the login worked but maimai NET offered no usable Aime card   |
// | NET_UNAVAILABLE       | 502    | maimai NET could not be read (network, an unexpected page...) |
//
// 503 and 400 are what iOS's automatic sync already reads as maintenance and as a rejected password
// (`MaimaiNETSyncFailure.classify`); before, both arrived as 500 and were retried as an outage.

export type NetImportFailureReason =
  | 'NET_MAINTENANCE'
  | 'INVALID_CREDENTIALS'
  | 'AIME_CARD_UNAVAILABLE'
  | 'NET_UNAVAILABLE'

const JST_OFFSET_MS = 9 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/**
 * The daily maintenance window of a maimai NET server that contains `now`, or null. Japan (maimaidx.jp) is in
 * maintenance every day from 4:00 to 7:00 JST (SEGA's guide to its NET services, https://otogame-net.com/faq/).
 * International (maimaidx-eng.com) has no window we can rely on: it answered normally at 05:31 JST on 2026-11-30.
 */
export const netMaintenanceWindow = (region: 'jp' | 'intl', now: Date): { start: Date; end: Date } | null => {
  if (region !== 'jp') return null
  const japan = new Date(now.getTime() + JST_OFFSET_MS)
  const hour = japan.getUTCHours()
  if (hour < 4 || hour >= 7) return null
  const midnight = Date.UTC(japan.getUTCFullYear(), japan.getUTCMonth(), japan.getUTCDate()) - JST_OFFSET_MS
  return { start: new Date(midnight + 4 * HOUR_MS), end: new Date(midnight + 7 * HOUR_MS) }
}

type Messages = {
  readonly maintenance: string
  /** `{time}` is the end, as H:MM in Japan time */
  readonly maintenanceUntil: string
  readonly invalidCredentials: string
  readonly aimeUnavailable: string
  readonly unavailable: string
}

/** Every language DXRating is translated into; English is the fallback */
const MESSAGES: Record<SupportedLocale, Messages> = {
  en: {
    maintenance: 'maimai NET is under maintenance. Try again after it ends.',
    maintenanceUntil: 'maimai NET is under maintenance until {time} (Japan time). Try again after that.',
    invalidCredentials: 'maimai NET did not accept the SEGA ID or password. Check them and try again.',
    aimeUnavailable: 'Signed in to maimai NET, but found no Aime card to use. Check the Aime registered on maimai NET.',
    unavailable: 'maimai NET could not be read. Try again later. The scores you already imported are safe.',
  },
  ja: {
    maintenance: 'maimai NETは現在メンテナンス中です。終了後にもう一度お試しください。',
    maintenanceUntil: 'maimai NETは日本時間{time}までメンテナンス中です。終了後にもう一度お試しください。',
    invalidCredentials: 'SEGA IDまたはパスワードが受け付けられませんでした。確認してもう一度お試しください。',
    aimeUnavailable:
      'maimai NETにログインできましたが、使えるAimeが見つかりませんでした。maimai NETでAimeの登録を確認してください。',
    unavailable:
      'maimai NETを読み込めませんでした。しばらくしてからもう一度お試しください。これまでに読み込んだスコアはそのまま残っています。',
  },
  ko: {
    maintenance: '현재 maimai NET 점검 중입니다. 점검이 끝난 후 다시 시도해 주세요.',
    maintenanceUntil: 'maimai NET은 일본 시간 {time}까지 점검 중입니다. 점검이 끝난 후 다시 시도해 주세요.',
    invalidCredentials: 'SEGA ID 또는 비밀번호가 거부되었습니다. 확인한 후 다시 시도해 주세요.',
    aimeUnavailable:
      'maimai NET에 로그인했지만 사용할 수 있는 Aime를 찾지 못했습니다. maimai NET에서 Aime 등록을 확인해 주세요.',
    unavailable:
      'maimai NET을 읽어오지 못했습니다. 잠시 후 다시 시도해 주세요. 지금까지 가져온 스코어는 그대로 남아 있습니다.',
  },
  'zh-Hans': {
    maintenance: 'maimai NET 正在维护，请在维护结束后重试。',
    maintenanceUntil: 'maimai NET 正在维护，预计于日本时间 {time} 结束，请在之后重试。',
    invalidCredentials: 'SEGA ID 或密码未被接受，请检查后重试。',
    aimeUnavailable: '已登录 maimai NET，但找不到可用的 Aime。请在 maimai NET 确认 Aime 的绑定状态。',
    unavailable: '无法读取 maimai NET，请稍后重试。之前导入的成绩都会保留。',
  },
  'zh-Hant': {
    maintenance: 'maimai NET 目前正在維護，請於維護結束後再試。',
    maintenanceUntil: 'maimai NET 正在維護，預計於日本時間 {time} 結束，請於之後再試。',
    invalidCredentials: 'SEGA ID 或密碼未被接受，請確認後再試一次。',
    aimeUnavailable: '已登入 maimai NET，但找不到可用的 Aime。請在 maimai NET 確認 Aime 的登錄狀態。',
    unavailable: '無法讀取 maimai NET，請稍後再試。先前匯入的成績都會保留。',
  },
  ms: {
    maintenance: 'maimai NET sedang diselenggara. Cuba lagi selepas penyelenggaraan tamat.',
    maintenanceUntil: 'maimai NET sedang diselenggara sehingga {time} (waktu Jepun). Cuba lagi selepas itu.',
    invalidCredentials: 'SEGA ID atau kata laluan tidak diterima. Semak dan cuba lagi.',
    aimeUnavailable:
      'Berjaya log masuk ke maimai NET, tetapi tiada Aime yang boleh digunakan. Semak Aime yang didaftarkan di maimai NET.',
    unavailable: 'maimai NET tidak dapat dibaca. Cuba lagi nanti. Skor yang telah anda import masih selamat.',
  },
  id: {
    maintenance: 'maimai NET sedang maintenance. Coba lagi setelah maintenance selesai.',
    maintenanceUntil: 'maimai NET sedang maintenance sampai pukul {time} (waktu Jepang). Coba lagi setelah itu.',
    invalidCredentials: 'SEGA ID atau kata sandi tidak diterima. Periksa lalu coba lagi.',
    aimeUnavailable:
      'Berhasil masuk ke maimai NET, tetapi tidak ada Aime yang bisa dipakai. Periksa Aime yang terdaftar di maimai NET.',
    unavailable: 'maimai NET tidak bisa dibaca. Coba lagi nanti. Skor yang sudah kamu impor tetap aman.',
  },
  fil: {
    maintenance: 'Naka-maintenance ang maimai NET. Subukang muli kapag tapos na ang maintenance.',
    maintenanceUntil: 'Naka-maintenance ang maimai NET hanggang {time} (oras sa Japan). Subukang muli pagkatapos nito.',
    invalidCredentials: 'Hindi tinanggap ang SEGA ID o password. Tingnan ang mga ito at subukang muli.',
    aimeUnavailable:
      'Naka-sign in sa maimai NET, pero walang magagamit na Aime. Tingnan ang Aime na naka-register sa maimai NET.',
    unavailable: 'Hindi mabasa ang maimai NET. Subukang muli mamaya. Ligtas pa rin ang mga score na na-import mo na.',
  },
  vi: {
    maintenance: 'maimai NET đang bảo trì. Hãy thử lại sau khi bảo trì kết thúc.',
    maintenanceUntil: 'maimai NET đang bảo trì đến {time} (giờ Nhật Bản). Hãy thử lại sau thời điểm đó.',
    invalidCredentials: 'SEGA ID hoặc mật khẩu không được chấp nhận. Hãy kiểm tra rồi thử lại.',
    aimeUnavailable:
      'Đã đăng nhập maimai NET nhưng không tìm thấy Aime nào dùng được. Hãy kiểm tra Aime đã đăng ký trên maimai NET.',
    unavailable: 'Không thể đọc maimai NET. Hãy thử lại sau. Điểm bạn đã nhập trước đó vẫn được giữ nguyên.',
  },
  th: {
    maintenance: 'maimai NET อยู่ระหว่างปิดปรับปรุง โปรดลองอีกครั้งหลังปิดปรับปรุงเสร็จ',
    maintenanceUntil: 'maimai NET ปิดปรับปรุงถึงเวลา {time} (เวลาญี่ปุ่น) โปรดลองอีกครั้งหลังจากนั้น',
    invalidCredentials: 'SEGA ID หรือรหัสผ่านไม่ได้รับการยอมรับ ตรวจสอบแล้วลองอีกครั้ง',
    aimeUnavailable: 'เข้าสู่ระบบ maimai NET ได้ แต่ไม่พบ Aime ที่ใช้ได้ ตรวจสอบ Aime ที่ลงทะเบียนไว้ใน maimai NET',
    unavailable: 'อ่าน maimai NET ไม่ได้ โปรดลองอีกครั้งในภายหลัง สกอร์ที่นำเข้าไว้แล้วยังอยู่ครบ',
  },
  my: {
    maintenance: 'maimai NET သည် ယခု ပြုပြင်ထိန်းသိမ်းမှု ပြုလုပ်နေပါသည်။ ပြီးဆုံးပြီးနောက် ထပ်စမ်းကြည့်ပါ။',
    maintenanceUntil: 'maimai NET သည် ဂျပန်စံတော်ချိန် {time} အထိ ပြုပြင်ထိန်းသိမ်းမှု ပြုလုပ်နေပါသည်။ ထို့နောက် ထပ်စမ်းကြည့်ပါ။',
    invalidCredentials: 'SEGA ID သို့မဟုတ် စကားဝှက်ကို လက်မခံပါ။ စစ်ဆေးပြီး ထပ်စမ်းကြည့်ပါ။',
    aimeUnavailable: 'maimai NET သို့ ဝင်နိုင်သော်လည်း အသုံးပြုနိုင်သော Aime မတွေ့ပါ။ maimai NET တွင် မှတ်ပုံတင်ထားသော Aime ကို စစ်ဆေးပါ။',
    unavailable: 'maimai NET ကို ဖတ်၍ မရပါ။ ခဏနေမှ ထပ်စမ်းကြည့်ပါ။ ယခင် တင်သွင်းထားသော score များ မပျောက်ပါ။',
  },
}

/** The end of a window as H:MM in Japan time, the way SEGA announces it */
const japanTime = (date: Date) => {
  const japan = new Date(date.getTime() + JST_OFFSET_MS)
  return `${japan.getUTCHours()}:${String(japan.getUTCMinutes()).padStart(2, '0')}`
}

export interface NetImportFailure {
  readonly error: ORPCError<string, unknown>
  /** The `Retry-After` header to send with it, in seconds */
  readonly retryAfterSeconds?: number
}

/**
 * The typed answer of a failed maimai NET import, or null for a failure that is not about maimai NET (a bug, the
 * database), which stays a 500. The message never holds upstream text: it is one of the fixed sentences above.
 */
export const netImportFailure = (
  error: unknown,
  { region, now, locale }: { region: 'jp' | 'intl'; now: Date; locale: SupportedLocale | null },
): NetImportFailure | null => {
  const messages = MESSAGES[locale ?? 'en']
  const fail = (code: string, reason: NetImportFailureReason, message: string, extra: Record<string, unknown> = {}) =>
    new ORPCError(code, { message, data: { reason, ...extra }, cause: error })

  if (error instanceof NetImportError) {
    switch (error.code) {
      case 'NET_MAINTENANCE': {
        const window = netMaintenanceWindow(region, now)
        if (!window) return { error: fail('SERVICE_UNAVAILABLE', 'NET_MAINTENANCE', messages.maintenance) }
        const retryAfterSeconds = Math.max(1, Math.ceil((window.end.getTime() - now.getTime()) / 1000))
        return {
          error: fail(
            'SERVICE_UNAVAILABLE',
            'NET_MAINTENANCE',
            messages.maintenanceUntil.replace('{time}', japanTime(window.end)),
            { retryAfter: window.end.toISOString(), retryAfterSeconds },
          ),
          retryAfterSeconds,
        }
      }
      case 'INVALID_CREDENTIALS':
        return { error: fail('BAD_REQUEST', 'INVALID_CREDENTIALS', messages.invalidCredentials) }
      case 'AIME_CARD_UNAVAILABLE':
        return { error: fail('UNPROCESSABLE_CONTENT', 'AIME_CARD_UNAVAILABLE', messages.aimeUnavailable) }
      default:
        return { error: fail('BAD_GATEWAY', 'NET_UNAVAILABLE', messages.unavailable) }
    }
  }
  if (error instanceof NetRequestError) {
    return { error: fail('BAD_GATEWAY', 'NET_UNAVAILABLE', messages.unavailable) }
  }
  return null
}