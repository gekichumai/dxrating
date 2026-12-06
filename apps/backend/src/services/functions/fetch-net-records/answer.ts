import type { SupportedLocale } from '@gekichumai/api-contract'
import { ORPCError } from '@orpc/server'
import { Data } from 'effect'
import {
  NET_REQUEST_OPERATION,
  NetImportError,
  NetRequestError,
  type NetImportErrorCode,
} from '../../../lib/functions/client'
import type { ServerImportErrorCode } from '../../cloud-save/server-imports'

/**
 * How every NET import route answers when maimai NET, not DXRating, is why the import failed: one row per failure,
 * read by `runNetImport` (run.ts), which fails with a {@link NetImportFailure} carrying the answer. The routes only
 * render it: `POST /io/import/maimai-net` with {@link netImportOrpcError}, the SSE and JSON functions as their `error`
 * event or JSON body, a cloud save job as its `serverImport` code. Without one table, one route answered a bare 500
 * while another sent the code (#706, gekichumai/dxrating-ios#242). A new `NetImportErrorCode` fails typecheck here
 * until it has an answer for every route.
 *
 * The status says who has to act: 503 for SEGA's maintenance (try later), 400 for a rejected login (fix the
 * credentials, or wait out SEGA's lockout: `LOGIN_RESTRICTED`), 422 for an account without a usable Aime card, 502 for
 * anything else SEGA answered or failed to answer. `data.code` is the stable code clients switch on. Inside the
 * Japanese server's daily maintenance window, `data.retryAfter` and `data.retryAfterSeconds` say when it ends (the
 * HTTP routes also send `Retry-After`).
 *
 * `message` is one of the fixed sentences below, in the request's language: iOS 0.4.0 and 0.5.0 show it as it is, so
 * it must be a sentence a player can act on, and it never holds upstream text (SEGA's page could echo the SEGA ID).
 * Newer clients word `data.code` themselves.
 *
 * A cloud save job keeps the codes its clients already know (meta#17 is review-gated): a lockout is a refused login.
 */
const ANSWERS = {
  NET_MAINTENANCE: { status: 503, orpc: 'SERVICE_UNAVAILABLE', serverImport: 'net_maintenance' },
  INVALID_CREDENTIALS: { status: 400, orpc: 'BAD_REQUEST', serverImport: 'invalid_credentials' },
  // a refused login too, so clients that only know the status pause or ask the player; `data.code` tells them apart
  LOGIN_RESTRICTED: { status: 400, orpc: 'BAD_REQUEST', serverImport: 'invalid_credentials' },
  AIME_CARD_UNAVAILABLE: { status: 422, orpc: 'UNPROCESSABLE_CONTENT', serverImport: 'aime_card_unavailable' },
  TOKEN_ERROR: { status: 502, orpc: 'BAD_GATEWAY', serverImport: 'token_error' },
  UNKNOWN_ERROR: { status: 502, orpc: 'BAD_GATEWAY', serverImport: 'upstream_error' },
  INTERNAL_ERROR: { status: 502, orpc: 'BAD_GATEWAY', serverImport: 'upstream_error' },
  // maimai NET did not answer at all (`NetRequestError`)
  NET_UNREACHABLE: { status: 502, orpc: 'BAD_GATEWAY', serverImport: 'upstream_error' },
} as const satisfies Record<
  NetImportErrorCode | 'NET_UNREACHABLE',
  {
    readonly status: 400 | 422 | 502 | 503
    readonly orpc: 'SERVICE_UNAVAILABLE' | 'BAD_REQUEST' | 'UNPROCESSABLE_CONTENT' | 'BAD_GATEWAY'
    readonly serverImport: ServerImportErrorCode
  }
>

export interface NetImportErrorData {
  /** The stable NET failure code, e.g. `NET_MAINTENANCE` or `INVALID_CREDENTIALS` */
  readonly code: NetImportErrorCode | 'NET_UNREACHABLE'
  /** The ERROR CODE maimai NET showed on its error page, digits only */
  readonly netErrorCode?: string
  /** `NET_MAINTENANCE` inside the daily window: when it ends (ISO 8601) */
  readonly retryAfter?: string
  /** `NET_MAINTENANCE` inside the daily window: seconds until `retryAfter`, also sent as `Retry-After` */
  readonly retryAfterSeconds?: number
}

export interface NetImportAnswerContext {
  readonly region: 'jp' | 'intl'
  readonly now: Date
  /** The request's language (`detectRequestLocale`); English when null */
  readonly locale: SupportedLocale | null
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/**
 * Each maimai NET server's daily maintenance, as [start, end) hours in Japan time.
 *
 * - Japan (maimaidx.jp): 4:00 to 7:00 JST (SEGA's guide to its NET services, https://otogame-net.com/faq/).
 * - International (maimaidx-eng.com): 1:00 to 2:00 JST. Not published by SEGA; read from production (meta#99): in the
 *   30 days to 2026-12-06 no international import succeeded between 16:00 and 17:00 UTC, against 22 to 91 in every
 *   other hour, the last success of each day was at 15:59 UTC or earlier and the first after it at 17:00 UTC or later.
 *   Through 2026-11-29 imports in that hour mostly met SEGA's maintenance page; since 2026-11-30 maimaidx-eng.com
 *   refuses the connection (`connect ECONNREFUSED`, DXRATING-BACKEND-27), which {@link maintenanceOfUnreachable} reads
 *   as this maintenance.
 */
const DAILY_MAINTENANCE: Record<'jp' | 'intl', { readonly start: number; readonly end: number }> = {
  jp: { start: 4, end: 7 },
  intl: { start: 1, end: 2 },
}

/** The daily maintenance window of a maimai NET server that contains `now`, or null */
export const netMaintenanceWindow = (region: 'jp' | 'intl', now: Date): { start: Date; end: Date } | null => {
  const { start, end } = DAILY_MAINTENANCE[region]
  const japan = new Date(now.getTime() + JST_OFFSET_MS)
  const hour = japan.getUTCHours()
  if (hour < start || hour >= end) return null
  const midnight = Date.UTC(japan.getUTCFullYear(), japan.getUTCMonth(), japan.getUTCDate()) - JST_OFFSET_MS
  return { start: new Date(midnight + start * HOUR_MS), end: new Date(midnight + end * HOUR_MS) }
}

/**
 * A request maimai NET did not answer at all (`NetRequestError`, e.g. `connect ECONNREFUSED`), made inside its
 * server's daily maintenance window, is that maintenance: `NET_MAINTENANCE`, so the player is told to come back when it
 * ends instead of "could not be read", the automatic import waits for the end, and Sentry neither reports it nor counts
 * it as an outage. Outside the window, and for anything else, the error is left as it is.
 */
export const maintenanceOfUnreachable = <E>(error: E, region: 'jp' | 'intl', now: Date): E | NetImportError =>
  error instanceof NetRequestError && error.operation === NET_REQUEST_OPERATION && netMaintenanceWindow(region, now)
    ? new NetImportError('NET_MAINTENANCE', 'maimai NET did not answer during its daily maintenance.')
    : error

type Messages = {
  readonly maintenance: string
  /** `{time}` is the end, as H:MM in Japan time */
  readonly maintenanceUntil: string
  readonly invalidCredentials: string
  /** SEGA locked the SEGA ID after failed logins: wait, don't retry */
  readonly loginRestricted: string
  readonly aimeUnavailable: string
  readonly unavailable: string
}

/** Every language DXRating is translated into; English is the fallback */
const MESSAGES: Record<SupportedLocale, Messages> = {
  en: {
    maintenance: 'maimai NET is under maintenance. Try again after it ends.',
    maintenanceUntil: 'maimai NET is under maintenance until {time} (Japan time). Try again after that.',
    invalidCredentials: 'maimai NET did not accept the SEGA ID or password. Check them and try again.',
    loginRestricted:
      'SEGA is temporarily restricting sign-in for this SEGA ID. Wait a while before trying again; repeated attempts can keep it restricted.',
    aimeUnavailable: 'Signed in to maimai NET, but found no Aime card to use. Check the Aime registered on maimai NET.',
    unavailable: 'maimai NET could not be read. Try again later. The scores you already imported are safe.',
  },
  ja: {
    maintenance: 'maimai NETは現在メンテナンス中です。終了後にもう一度お試しください。',
    maintenanceUntil: 'maimai NETは日本時間{time}までメンテナンス中です。終了後にもう一度お試しください。',
    invalidCredentials: 'SEGA IDまたはパスワードが受け付けられませんでした。確認してもう一度お試しください。',
    loginRestricted:
      'SEGAがこのSEGA IDのログインを一時的に制限しています。しばらく待ってからお試しください。続けて試すと制限が解除されないことがあります。',
    aimeUnavailable:
      'maimai NETにログインできましたが、使えるAimeが見つかりませんでした。maimai NETでAimeの登録を確認してください。',
    unavailable:
      'maimai NETを読み込めませんでした。しばらくしてからもう一度お試しください。これまでに読み込んだスコアはそのまま残っています。',
  },
  ko: {
    maintenance: '현재 maimai NET 점검 중입니다. 점검이 끝난 후 다시 시도해 주세요.',
    maintenanceUntil: 'maimai NET은 일본 시간 {time}까지 점검 중입니다. 점검이 끝난 후 다시 시도해 주세요.',
    invalidCredentials: 'SEGA ID 또는 비밀번호가 거부되었습니다. 확인한 후 다시 시도해 주세요.',
    loginRestricted:
      'SEGA가 이 SEGA ID의 로그인을 일시적으로 제한하고 있습니다. 잠시 기다린 후 다시 시도해 주세요. 계속 시도하면 제한이 풀리지 않을 수 있습니다.',
    aimeUnavailable:
      'maimai NET에 로그인했지만 사용할 수 있는 Aime를 찾지 못했습니다. maimai NET에서 Aime 등록을 확인해 주세요.',
    unavailable:
      'maimai NET을 읽어오지 못했습니다. 잠시 후 다시 시도해 주세요. 지금까지 가져온 스코어는 그대로 남아 있습니다.',
  },
  'zh-Hans': {
    maintenance: 'maimai NET 正在维护，请在维护结束后重试。',
    maintenanceUntil: 'maimai NET 正在维护，预计于日本时间 {time} 结束，请在之后重试。',
    invalidCredentials: 'SEGA ID 或密码未被接受，请检查后重试。',
    loginRestricted: 'SEGA 暂时限制了这个 SEGA ID 的登录。请稍等一段时间再试，反复尝试可能会让限制持续。',
    aimeUnavailable: '已登录 maimai NET，但找不到可用的 Aime。请在 maimai NET 确认 Aime 的绑定状态。',
    unavailable: '无法读取 maimai NET，请稍后重试。之前导入的成绩都会保留。',
  },
  'zh-Hant': {
    maintenance: 'maimai NET 目前正在維護，請於維護結束後再試。',
    maintenanceUntil: 'maimai NET 正在維護，預計於日本時間 {time} 結束，請於之後再試。',
    invalidCredentials: 'SEGA ID 或密碼未被接受，請確認後再試一次。',
    loginRestricted: 'SEGA 暫時限制了這個 SEGA ID 的登入。請稍等一段時間再試，反覆嘗試可能會讓限制持續。',
    aimeUnavailable: '已登入 maimai NET，但找不到可用的 Aime。請在 maimai NET 確認 Aime 的登錄狀態。',
    unavailable: '無法讀取 maimai NET，請稍後再試。先前匯入的成績都會保留。',
  },
  ms: {
    maintenance: 'maimai NET sedang diselenggara. Cuba lagi selepas penyelenggaraan tamat.',
    maintenanceUntil: 'maimai NET sedang diselenggara sehingga {time} (waktu Jepun). Cuba lagi selepas itu.',
    invalidCredentials: 'SEGA ID atau kata laluan tidak diterima. Semak dan cuba lagi.',
    loginRestricted:
      'SEGA menyekat log masuk untuk SEGA ID ini buat sementara. Tunggu sebentar sebelum mencuba lagi; percubaan berulang boleh mengekalkan sekatan.',
    aimeUnavailable:
      'Berjaya log masuk ke maimai NET, tetapi tiada Aime yang boleh digunakan. Semak Aime yang didaftarkan di maimai NET.',
    unavailable: 'maimai NET tidak dapat dibaca. Cuba lagi nanti. Skor yang telah anda import masih selamat.',
  },
  id: {
    maintenance: 'maimai NET sedang maintenance. Coba lagi setelah maintenance selesai.',
    maintenanceUntil: 'maimai NET sedang maintenance sampai pukul {time} (waktu Jepang). Coba lagi setelah itu.',
    invalidCredentials: 'SEGA ID atau kata sandi tidak diterima. Periksa lalu coba lagi.',
    loginRestricted:
      'SEGA membatasi login untuk SEGA ID ini untuk sementara. Tunggu sebentar sebelum mencoba lagi; percobaan berulang bisa membuat pembatasan berlanjut.',
    aimeUnavailable:
      'Berhasil masuk ke maimai NET, tetapi tidak ada Aime yang bisa dipakai. Periksa Aime yang terdaftar di maimai NET.',
    unavailable: 'maimai NET tidak bisa dibaca. Coba lagi nanti. Skor yang sudah kamu impor tetap aman.',
  },
  fil: {
    maintenance: 'Naka-maintenance ang maimai NET. Subukang muli kapag tapos na ang maintenance.',
    maintenanceUntil: 'Naka-maintenance ang maimai NET hanggang {time} (oras sa Japan). Subukang muli pagkatapos nito.',
    invalidCredentials: 'Hindi tinanggap ang SEGA ID o password. Tingnan ang mga ito at subukang muli.',
    loginRestricted:
      'Pansamantalang nililimitahan ng SEGA ang pag-sign in sa SEGA ID na ito. Maghintay muna bago subukang muli; puwedeng tumagal ang limitasyon kung paulit-ulit kang susubok.',
    aimeUnavailable:
      'Naka-sign in sa maimai NET, pero walang magagamit na Aime. Tingnan ang Aime na naka-register sa maimai NET.',
    unavailable: 'Hindi mabasa ang maimai NET. Subukang muli mamaya. Ligtas pa rin ang mga score na na-import mo na.',
  },
  vi: {
    maintenance: 'maimai NET đang bảo trì. Hãy thử lại sau khi bảo trì kết thúc.',
    maintenanceUntil: 'maimai NET đang bảo trì đến {time} (giờ Nhật Bản). Hãy thử lại sau thời điểm đó.',
    invalidCredentials: 'SEGA ID hoặc mật khẩu không được chấp nhận. Hãy kiểm tra rồi thử lại.',
    loginRestricted:
      'SEGA đang tạm hạn chế đăng nhập cho SEGA ID này. Hãy chờ một lúc rồi thử lại; thử liên tục có thể khiến hạn chế kéo dài.',
    aimeUnavailable:
      'Đã đăng nhập maimai NET nhưng không tìm thấy Aime nào dùng được. Hãy kiểm tra Aime đã đăng ký trên maimai NET.',
    unavailable: 'Không thể đọc maimai NET. Hãy thử lại sau. Điểm bạn đã nhập trước đó vẫn được giữ nguyên.',
  },
  th: {
    maintenance: 'maimai NET อยู่ระหว่างปิดปรับปรุง โปรดลองอีกครั้งหลังปิดปรับปรุงเสร็จ',
    maintenanceUntil: 'maimai NET ปิดปรับปรุงถึงเวลา {time} (เวลาญี่ปุ่น) โปรดลองอีกครั้งหลังจากนั้น',
    invalidCredentials: 'SEGA ID หรือรหัสผ่านไม่ได้รับการยอมรับ ตรวจสอบแล้วลองอีกครั้ง',
    loginRestricted: 'SEGA จำกัดการเข้าสู่ระบบของ SEGA ID นี้ชั่วคราว โปรดรอสักครู่ก่อนลองอีกครั้ง การลองซ้ำอาจทำให้ถูกจำกัดต่อไป',
    aimeUnavailable: 'เข้าสู่ระบบ maimai NET ได้ แต่ไม่พบ Aime ที่ใช้ได้ ตรวจสอบ Aime ที่ลงทะเบียนไว้ใน maimai NET',
    unavailable: 'อ่าน maimai NET ไม่ได้ โปรดลองอีกครั้งในภายหลัง สกอร์ที่นำเข้าไว้แล้วยังอยู่ครบ',
  },
  my: {
    maintenance: 'maimai NET သည် ယခု ပြုပြင်ထိန်းသိမ်းမှု ပြုလုပ်နေပါသည်။ ပြီးဆုံးပြီးနောက် ထပ်စမ်းကြည့်ပါ။',
    maintenanceUntil: 'maimai NET သည် ဂျပန်စံတော်ချိန် {time} အထိ ပြုပြင်ထိန်းသိမ်းမှု ပြုလုပ်နေပါသည်။ ထို့နောက် ထပ်စမ်းကြည့်ပါ။',
    invalidCredentials: 'SEGA ID သို့မဟုတ် စကားဝှက်ကို လက်မခံပါ။ စစ်ဆေးပြီး ထပ်စမ်းကြည့်ပါ။',
    loginRestricted:
      'SEGA က ဤ SEGA ID ၏ ဝင်ရောက်မှုကို ယာယီ ကန့်သတ်ထားပါသည်။ ခဏစောင့်ပြီးမှ ထပ်စမ်းကြည့်ပါ။ ထပ်ခါထပ်ခါ စမ်းလျှင် ကန့်သတ်မှု ဆက်ရှိနေနိုင်ပါသည်။',
    aimeUnavailable: 'maimai NET သို့ ဝင်နိုင်သော်လည်း အသုံးပြုနိုင်သော Aime မတွေ့ပါ။ maimai NET တွင် မှတ်ပုံတင်ထားသော Aime ကို စစ်ဆေးပါ။',
    unavailable: 'maimai NET ကို ဖတ်၍ မရပါ။ ခဏနေမှ ထပ်စမ်းကြည့်ပါ။ ယခင် တင်သွင်းထားသော score များ မပျောက်ပါ။',
  },
}

/** The end of a window as H:MM in Japan time, the way SEGA announces it */
const japanTime = (date: Date) => {
  const japan = new Date(date.getTime() + JST_OFFSET_MS)
  return `${japan.getUTCHours()}:${String(japan.getUTCMinutes()).padStart(2, '0')}`
}

/** What a NET import route answers for a failure of maimai NET, whatever its transport */
export interface NetImportAnswer {
  readonly status: (typeof ANSWERS)[keyof typeof ANSWERS]['status']
  /** A fixed sentence in the request's language, never upstream text */
  readonly message: string
  readonly data: NetImportErrorData
  /** `score_import_jobs.error_code` of a cloud save job that failed this way */
  readonly serverImportCode: ServerImportErrorCode
}

/** A NET import failed because of maimai NET; `answer` is what every route sends, `cause` the NET failure */
export class NetImportFailure extends Data.TaggedError('NetImportFailure')<{
  readonly answer: NetImportAnswer
  readonly cause: NetImportError | NetRequestError
}> {}

const answerOf = (error: NetImportError | NetRequestError, { region, now, locale }: NetImportAnswerContext) => {
  const messages = MESSAGES[locale ?? 'en']
  const code = error instanceof NetImportError ? error.code : 'NET_UNREACHABLE'
  const row = ANSWERS[code]
  const base: NetImportErrorData = {
    code,
    ...(error instanceof NetImportError && error.netErrorCode ? { netErrorCode: error.netErrorCode } : {}),
  }
  const answer = (message: string, extra: Partial<NetImportErrorData> = {}): NetImportAnswer => ({
    status: row.status,
    message,
    data: { ...base, ...extra },
    serverImportCode: row.serverImport,
  })
  switch (code) {
    case 'NET_MAINTENANCE': {
      const window = netMaintenanceWindow(region, now)
      if (!window) return answer(messages.maintenance)
      const retryAfterSeconds = Math.max(1, Math.ceil((window.end.getTime() - now.getTime()) / 1000))
      return answer(messages.maintenanceUntil.replace('{time}', japanTime(window.end)), {
        retryAfter: window.end.toISOString(),
        retryAfterSeconds,
      })
    }
    case 'INVALID_CREDENTIALS':
      return answer(messages.invalidCredentials)
    case 'LOGIN_RESTRICTED':
      return answer(messages.loginRestricted)
    case 'AIME_CARD_UNAVAILABLE':
      return answer(messages.aimeUnavailable)
    default:
      // SEGA's own error code helps support; the rest of its page is never repeated
      return answer(
        base.netErrorCode ? `${messages.unavailable} (ERROR CODE ${base.netErrorCode})` : messages.unavailable,
      )
  }
}

/** A failure of maimai NET as a {@link NetImportFailure}; any other failure is left as it is */
export const netImportFailure = <E>(
  error: E,
  context: NetImportAnswerContext = { region: 'jp', now: new Date(), locale: null },
): NetImportFailure | Exclude<E, NetImportError | NetRequestError> =>
  error instanceof NetImportError || error instanceof NetRequestError
    ? new NetImportFailure({ answer: answerOf(error, context), cause: error })
    : (error as Exclude<E, NetImportError | NetRequestError>)

/**
 * `POST /io/import/maimai-net`'s rendering of a {@link NetImportFailure}: the answer as an `ORPCError` (declared with
 * `.errors` on the contract), with `Retry-After` set on `resHeaders` when the answer knows it. The NET failure stays
 * in `cause`, so Sentry's classification (`classifyFailure`) still sees its code and step. Any other failure is left
 * as it is.
 */
export const netImportOrpcError = <E>(
  error: E,
  resHeaders?: Headers,
): ORPCError<string, NetImportErrorData> | Exclude<E, NetImportFailure> => {
  if (!(error instanceof NetImportFailure)) return error as Exclude<E, NetImportFailure>
  const { answer } = error
  if (answer.data.retryAfterSeconds !== undefined) {
    resHeaders?.set('Retry-After', String(answer.data.retryAfterSeconds))
  }
  return new ORPCError(ANSWERS[answer.data.code].orpc, {
    message: answer.message,
    data: answer.data,
    cause: error.cause,
  })
}