import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import plugin from '../index.ts'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'tsx' } } })
const useHook = { message: /^Start passkey autofill with useConditionalPasskey/ }
const passSignal = { message: /^navigator\.credentials\.(get|create)\(\) without a signal/ }

tester.run('webauthn-request-owner', plugin.rules['webauthn-request-owner'], {
  valid: [
    'authClient.signIn.passkey()',
    'authClient.passkey.addPasskey({ useAutoRegister: true })',
    'navigator.credentials.get({ publicKey, mediation: "conditional", signal: controller.signal })',
    'navigator.credentials.create({ ...options })',
    'cache.get({ key })',
  ],
  invalid: [
    { code: 'await authClient.signIn.passkey({ autoFill: true })', errors: [useHook] },
    { code: 'navigator.credentials.get({ publicKey, mediation: "conditional" })', errors: [passSignal] },
    { code: 'window.navigator.credentials.create({ publicKey })', errors: [passSignal] },
    { code: 'navigator.credentials.get(options)', errors: [passSignal] },
  ],
})