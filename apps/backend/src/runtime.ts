import { Layer, ManagedRuntime } from 'effect'
import { Authentication, AuthenticationLive } from './auth'
import {
  CatalogIdentities,
  CatalogIdentitiesLive,
  McpCatalogSource,
  McpCatalogSourceLive,
} from './services/application'
import { BuildInformation, BuildInformationLive } from './version'
import { AppConfigLive, type AppConfig } from './config'
import { DatabaseLive, type Database } from './db/index'
import { createRequestRunner } from './request-runner'
import { ApiUsageLive, type ApiUsage } from './services/api-usage'
import { McpUsageLive, type McpUsage } from './services/mcp/telemetry'
import { McpAnalyticsLive, type McpAnalyticsService } from './services/mcp/analytics'
import { ApplicationCacheLive, type ApplicationCache } from './services/cache'
import { HttpClientLive, type HttpClient } from './services/http-client'
import { FeatureFlagsLive, type FeatureFlags } from './services/feature-flags'
import { MailerLive, type Mailer } from './services/mailer'
import { WalletCardsLive, type WalletCards } from './services/wallet/index'
import { EmailVerificationProtocolLive } from './services/email-verification-protocol'
import { TracingLive, withActiveRequestSpan } from './tracing'

// One value, so the application and Better Auth share a single mailer (layers are memoized by reference)
const MailerLayer = MailerLive.pipe(Layer.provide(Layer.merge(AppConfigLive, HttpClientLive)))

export const ApplicationLive = Layer.mergeAll(
  AppConfigLive,
  DatabaseLive,
  ApplicationCacheLive,
  ApiUsageLive,
  McpUsageLive,
  McpAnalyticsLive,
  HttpClientLive,
  MailerLayer,
  AuthenticationLive.pipe(
    Layer.provide(
      Layer.mergeAll(AppConfigLive, DatabaseLive, MailerLayer, EmailVerificationProtocolLive, HttpClientLive),
    ),
  ),
  CatalogIdentitiesLive.pipe(Layer.provide(DatabaseLive)),
  McpCatalogSourceLive.pipe(Layer.provide(DatabaseLive)),
  BuildInformationLive.pipe(Layer.provide(HttpClientLive)),
  FeatureFlagsLive.pipe(Layer.provide(Layer.merge(AppConfigLive, DatabaseLive))),
  WalletCardsLive.pipe(Layer.provide(AppConfigLive)),
).pipe(Layer.provideMerge(TracingLive))
export type ApplicationServices =
  | AppConfig
  | Database
  | ApplicationCache
  | ApiUsage
  | McpUsage
  | McpAnalyticsService
  | HttpClient
  | Mailer
  | Authentication
  | CatalogIdentities
  | McpCatalogSource
  | BuildInformation
  | FeatureFlags
  | WalletCards
export const appRuntime = ManagedRuntime.make(ApplicationLive)

const requests = createRequestRunner(appRuntime)

/** The sole application runtime boundary used by HTTP and SDK adapters. */
export const runApp: typeof requests.run = (effect, options) => requests.run(withActiveRequestSpan(effect), options)
export const superviseApp: typeof requests.supervise = (effect) => requests.supervise(withActiveRequestSpan(effect))
export const shutdownApp = requests.shutdown