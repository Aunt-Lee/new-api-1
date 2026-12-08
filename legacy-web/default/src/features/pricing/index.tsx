/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQueries } from '@tanstack/react-query'
import { AlertTriangle, ShieldCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  isNewModel,
  modelPricingConfig,
} from '@/features/home/model-pricing-config'
import { getPerfMetrics } from '@/features/performance-metrics/api'
import {
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

// 缓存命中率低于该阈值时不在前台展示数字，只显示占位符。

// Groups whose cache hit rate is known to be low get a warning badge next to
// the group tab, mirroring the limited-time badge used for Gpt Cheap.
const LOW_CACHE_GROUPS = ['Gemini Ultra']

// Groups backed by the official provider get a positive "Official" badge next
// to the group tab, using the same shield treatment as the vendor trust tag.
const OFFICIAL_GROUPS = ['Claude Max', 'Gpt Pro']

import {
  ModelDetailsDrawer,
  PelicanTestSection,
  PricingModelList,
} from './components'
import { UptimeSparkline } from './components/model-details-uptime-sparkline'
import { LIMITED_TIME_GROUPS } from './components/pelican-test-section'
import { EXCLUDED_GROUPS } from './constants'
import { usePricingData } from './hooks/use-pricing-data'
import type { UptimeDayPoint } from './lib/mock-stats'
import { getModelUsableGroupRatios } from './lib/model-helpers'

const GROUP_PERFORMANCE_MODELS = {
  'Claude Cursor': 'claude-sonnet-5-5',
  'Claude Kiro': 'claude-sonnet-5',
  'Claude Max': 'claude-sonnet-5',
  'Gpt Pro': 'gpt-6.1-sol',
  'Gpt Cheap': 'gpt-6.2-sol',
  'Gpt Plus&Team': 'gpt-6.1-sol',
  Luna: 'gpt-5.6-luna',
  'Gemini Ultra': 'gemini-4-hydrogen',
  'Grok Heavy': 'grok-4.5',
  'Grok Ultra': 'grok-4.7',
  'DeepSeek-Pro': 'deepseek-v4-pro-0813',
  'DeepSeek-Flash': 'deepseek-v4.1-flash-1017',
} as const

// 缓存命中率展示总开关：暂时隐藏，改为 true 即可恢复。
const SHOW_CACHE_HIT_RATE = false
// Cache hit rate shows a number only once 3000 token-reporting requests
// have accumulated in the recent-requests window.
const CACHE_HIT_MIN_REQUESTS = 3000

// Vendor tags keyed by lowercased vendor name.
const VENDOR_TAGS: Record<string, string> = {
  openai: 'No model downgrade',
}

const PERFORMANCE_SOURCE_MODELS = [
  ...new Set(Object.values(GROUP_PERFORMANCE_MODELS)),
]

export function Pricing() {
  const { t } = useTranslation()
  const [selectedVendor, setSelectedVendor] = useState('')
  const [selectedRatio, setSelectedRatio] = useState<number | null>(null)
  const [selectedModelName, setSelectedModelName] = useState<string | null>(
    null
  )
  const {
    models,
    vendors,
    groupRatio,
    usableGroup,
    endpointMap,
    autoGroups,
    isLoading,
    priceRate,
    usdExchangeRate,
  } = usePricingData()
  // Fixed source models (success rate) plus every model enabled in any
  // performance group (cache hit rate takes the best across them).
  const cacheHitSourceModels = useMemo(() => {
    const names = new Set<string>(PERFORMANCE_SOURCE_MODELS)
    const perfGroups = new Set(Object.keys(GROUP_PERFORMANCE_MODELS))
    for (const model of models) {
      if ((model.enable_groups ?? []).some((group) => perfGroups.has(group))) {
        names.add(model.model_name)
      }
    }
    return [...names]
  }, [models])
  const performanceQueries = useQueries({
    queries: cacheHitSourceModels.map((modelName) => ({
      queryKey: ['perf-metrics', modelName],
      queryFn: () => getPerfMetrics(modelName),
      staleTime: 5 * 60 * 1000,
      refetchInterval: 5 * 60 * 1000,
      refetchOnMount: 'always',
      retry: false,
    })),
  })
  const groupSuccessRates = new Map<string, number>()
  const groupSuccessRateSeries = new Map<string, UptimeDayPoint[]>()
  const groupCacheHitRates = new Map<string, number>()
  for (const [index, modelName] of cacheHitSourceModels.entries()) {
    const groups = performanceQueries[index]?.data?.data.groups ?? []
    for (const [groupName, sourceModel] of Object.entries(
      GROUP_PERFORMANCE_MODELS
    )) {
      if (sourceModel !== modelName) continue
      const performance = groups.find((group) => group.group === groupName)
      if (performance && Number.isFinite(performance.success_rate)) {
        groupSuccessRates.set(groupName, performance.success_rate)
        groupSuccessRateSeries.set(
          groupName,
          performance.series.map((point) => {
            const successRate = Number.isFinite(point.success_rate)
              ? Math.round(
                  Math.min(100, Math.max(0, point.success_rate)) * 100
                ) / 100
              : 0
            return {
              date: new Date(point.ts * 1000).toISOString(),
              uptime_pct: successRate,
              incidents: successRate < 100 ? 1 : 0,
              outage_minutes: 0,
            }
          })
        )
      }
    }
  }

  // Cache hit rate: take the best value across every model enabled in the
  // group instead of relying on the single fixed source model. The request
  // count is stored alongside the rate because the recent-requests window
  // is per model query, so the count backs the exact rate being shown.
  const cacheHitBestByGroup = new Map<
    string,
    { rate: number; requests: number }
  >()
  for (const [index] of cacheHitSourceModels.entries()) {
    const groups = performanceQueries[index]?.data?.data.groups ?? []
    for (const performance of groups) {
      if (!(performance.group in GROUP_PERFORMANCE_MODELS)) continue
      if (!Number.isFinite(performance.cache_hit_rate)) continue
      const best = cacheHitBestByGroup.get(performance.group)
      if (!best || performance.cache_hit_rate > best.rate) {
        cacheHitBestByGroup.set(performance.group, {
          rate: performance.cache_hit_rate,
          requests: performance.token_request_count ?? 0,
        })
      }
    }
  }
  const cacheHitRequestCounts = new Map<string, number>()
  for (const [groupName, best] of cacheHitBestByGroup) {
    groupCacheHitRates.set(groupName, best.rate)
    cacheHitRequestCounts.set(groupName, best.requests)
  }

  const visibleVendors = useMemo(() => {
    const vendorOrder = ['anthropic', 'openai', 'xai']
    return vendors
      .filter((vendor) => models.some((model) => model.vendor_id === vendor.id))
      .sort((left, right) => {
        const leftOrder = vendorOrder.indexOf(left.name.toLowerCase())
        const rightOrder = vendorOrder.indexOf(right.name.toLowerCase())
        if (leftOrder === -1 && rightOrder === -1) return 0
        if (leftOrder === -1) return 1
        if (rightOrder === -1) return -1
        return leftOrder - rightOrder
      })
  }, [models, vendors])
  const activeVendor = visibleVendors.some(
    (vendor) => String(vendor.id) === selectedVendor
  )
    ? selectedVendor
    : String(visibleVendors[0]?.id ?? '')
  const modelOrder = useMemo(
    () =>
      new Map<string, number>(
        modelPricingConfig.map((model, index) => [model.name, index])
      ),
    []
  )
  const vendorModels = useMemo(
    () =>
      models
        .filter((model) => String(model.vendor_id) === activeVendor)
        .sort((left, right) => {
          // Keep newly launched models at the top regardless of the config
          // array order, active vendor or selected group ratio.
          const leftNew = isNewModel(left.model_name) ? 0 : 1
          const rightNew = isNewModel(right.model_name) ? 0 : 1
          const leftOrder =
            modelOrder.get(left.model_name) ?? Number.MAX_SAFE_INTEGER
          const rightOrder =
            modelOrder.get(right.model_name) ?? Number.MAX_SAFE_INTEGER
          return (
            leftNew - rightNew ||
            leftOrder - rightOrder ||
            left.model_name.localeCompare(right.model_name)
          )
        }),
    [activeVendor, modelOrder, models]
  )
  const ratioOptions = useMemo(() => {
    const groupsByRatio = new Map<number, Set<string>>()

    for (const model of vendorModels) {
      for (const group of model.enable_groups) {
        if (EXCLUDED_GROUPS.includes(group) || !(group in usableGroup)) continue
        const ratio = groupRatio[group]
        if (
          typeof ratio !== 'number' ||
          !Number.isFinite(ratio) ||
          ratio <= 0
        ) {
          continue
        }

        const groups = groupsByRatio.get(ratio) ?? new Set<string>()
        groups.add(group)
        groupsByRatio.set(ratio, groups)
      }
    }

    if (groupsByRatio.size === 0) {
      groupsByRatio.set(1, new Set())
    }

    return [...groupsByRatio.entries()]
      .sort(([left], [right]) => left - right)
      .map(([ratio, groups]) => ({
        ratio,
        groups: [...groups].sort((left, right) => left.localeCompare(right)),
      }))
  }, [groupRatio, usableGroup, vendorModels])
  const availableRatios = ratioOptions.map((option) => option.ratio)
  const activeRatio =
    selectedRatio !== null && availableRatios.includes(selectedRatio)
      ? selectedRatio
      : (availableRatios[0] ?? 1)
  const activeRatioOption = ratioOptions.find(
    (option) => option.ratio === activeRatio
  )
  const activeGroups = activeRatioOption?.groups ?? []
  const activePerformanceGroups = activeGroups.filter(
    (group) => group in GROUP_PERFORMANCE_MODELS
  )
  // Descriptions are backend-provided; skip groups without a usable value.
  const activeGroupDescriptions = activeGroups
    .map((group) => ({ group, description: usableGroup[group] }))
    .filter(
      (entry) =>
        typeof entry.description === 'string' && entry.description.trim() !== ''
    )
  const visibleModels = useMemo(
    () =>
      vendorModels
        .filter((model) =>
          getModelUsableGroupRatios(model, groupRatio, usableGroup).includes(
            activeRatio
          )
        )
        .sort((left, right) => {
          // Keep newly launched models at the top regardless of the config
          // array order, active vendor or selected group ratio.
          const leftNew = isNewModel(left.model_name) ? 0 : 1
          const rightNew = isNewModel(right.model_name) ? 0 : 1
          const leftOrder =
            modelOrder.get(left.model_name) ?? Number.MAX_SAFE_INTEGER
          const rightOrder =
            modelOrder.get(right.model_name) ?? Number.MAX_SAFE_INTEGER
          return (
            leftNew - rightNew ||
            leftOrder - rightOrder ||
            left.model_name.localeCompare(right.model_name)
          )
        }),
    [activeRatio, groupRatio, modelOrder, usableGroup, vendorModels]
  )
  const selectedModel = useMemo(
    () =>
      selectedModelName
        ? models.find((model) => model.model_name === selectedModelName) || null
        : null,
    [models, selectedModelName]
  )

  return (
    <PublicLayout showMainContainer={false}>
      <PageTransition className='mx-auto w-full max-w-[1500px] px-4 pt-24 pb-10 sm:px-6 lg:px-8'>
        {isLoading ? (
          <div className='space-y-5'>
            <Skeleton className='h-20 rounded-2xl' />
            <Skeleton className='h-[560px] rounded-2xl' />
          </div>
        ) : (
          <>
            <header className='mx-auto mb-8 max-w-3xl text-center sm:mb-10'>
              <h1 className='text-4xl leading-tight font-bold sm:text-5xl'>
                {t('Model Square')}
              </h1>
              <p className='text-muted-foreground mt-4 text-sm sm:text-base'>
                {t('This site currently has {{count}} models enabled', {
                  count: models.length,
                })}
              </p>
            </header>

            <Card size='sm' className='mb-5'>
              <CardHeader>
                <CardTitle>{t('Provider')}</CardTitle>
              </CardHeader>
              <CardContent className='flex flex-col gap-3'>
                <div className='overflow-x-auto overflow-y-hidden pb-1'>
                  <Tabs
                    value={activeVendor}
                    onValueChange={(value) => {
                      setSelectedVendor(value)
                      setSelectedRatio(null)
                    }}
                  >
                    <TabsList className='h-10 w-max justify-start'>
                      {visibleVendors.map((vendor) => {
                        const vendorTag = VENDOR_TAGS[vendor.name.toLowerCase()]
                        return (
                          <TabsTrigger
                            key={vendor.id}
                            value={String(vendor.id)}
                            className='h-9 flex-none px-4'
                          >
                            {vendor.icon && getLobeIcon(vendor.icon, 16)}
                            {vendor.name}
                            {vendorTag && (
                              <span className='ml-0.5 inline-flex items-center gap-1 text-emerald-500'>
                                <ShieldCheck className='h-3.5 w-3.5' />
                                {String(vendor.id) === activeVendor && (
                                  <span className='text-[10px] leading-none'>
                                    {t(vendorTag)}
                                  </span>
                                )}
                              </span>
                            )}
                          </TabsTrigger>
                        )
                      })}
                    </TabsList>
                  </Tabs>
                </div>
                {ratioOptions.length > 0 && (
                  <>
                    <Separator />
                    <div className='flex flex-col gap-2'>
                      <div className='text-muted-foreground text-xs font-medium'>
                        {t('Group')}
                      </div>
                      <div className='flex min-w-0 items-center gap-3'>
                        <div className='min-w-0 flex-1 overflow-x-auto py-1'>
                          <Tabs
                            value={String(activeRatio)}
                            onValueChange={(value) =>
                              setSelectedRatio(Number(value))
                            }
                          >
                            <TabsList className='h-auto min-h-10 w-max justify-start'>
                              {ratioOptions.map((option) => (
                                <TabsTrigger
                                  key={option.ratio}
                                  value={String(option.ratio)}
                                  className='h-9 flex-none gap-1.5 px-3'
                                >
                                  {option.groups.length > 0 && (
                                    <span className='flex items-center gap-1.5'>
                                      {option.groups.map((group, index) => (
                                        <span key={group}>
                                          {index > 0 && (
                                            <span className='text-muted-foreground mr-1.5'>
                                              /
                                            </span>
                                          )}
                                          {group}
                                          {LIMITED_TIME_GROUPS.includes(
                                            group
                                          ) && (
                                            <Badge
                                              variant='outline'
                                              className='ml-1.5 h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] leading-none font-semibold text-amber-600 dark:text-amber-400'
                                            >
                                              {t('Limited time')}
                                            </Badge>
                                          )}
                                          {LOW_CACHE_GROUPS.includes(group) && (
                                            <Badge
                                              variant='outline'
                                              className='ml-1.5 inline-flex h-4 items-center gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] leading-none font-semibold text-amber-600 dark:text-amber-400'
                                              title={t('Low Cache')}
                                            >
                                              <AlertTriangle className='size-2.5' />
                                              {t('Low Cache')}
                                            </Badge>
                                          )}
                                          {OFFICIAL_GROUPS.includes(group) && (
                                            <Badge
                                              variant='outline'
                                              className='ml-1.5 inline-flex h-4 items-center gap-1 border-emerald-500/40 bg-emerald-500/10 px-1.5 text-[10px] leading-none font-semibold text-emerald-600 dark:text-emerald-400'
                                              title={t('Official')}
                                            >
                                              <ShieldCheck className='size-2.5' />
                                              {t('Official')}
                                            </Badge>
                                          )}
                                        </span>
                                      ))}
                                    </span>
                                  )}
                                  <span className='font-mono'>
                                    ({option.ratio}x)
                                  </span>
                                </TabsTrigger>
                              ))}
                            </TabsList>
                          </Tabs>
                        </div>
                        {activePerformanceGroups.length > 0 && (
                          <div className='flex shrink-0 items-center gap-3 border-l pl-3 text-xs'>
                            {activePerformanceGroups.map((group) => {
                              const sourceModel =
                                GROUP_PERFORMANCE_MODELS[
                                  group as keyof typeof GROUP_PERFORMANCE_MODELS
                                ]
                              const successRate = groupSuccessRates.get(group)
                              const successRateSeries =
                                groupSuccessRateSeries.get(group) ?? []
                              const cacheHitRate =
                                groupCacheHitRates.get(group) ?? Number.NaN
                              const showCacheHitRate =
                                Number.isFinite(cacheHitRate) &&
                                (cacheHitRequestCounts.get(group) ?? 0) >=
                                  CACHE_HIT_MIN_REQUESTS

                              return (
                                <div
                                  key={group}
                                  className='flex items-center gap-2'
                                >
                                  <span
                                    className='text-muted-foreground max-w-32 truncate font-mono'
                                    title={sourceModel}
                                  >
                                    {sourceModel}
                                  </span>
                                  {successRateSeries.length > 0 && (
                                    <UptimeSparkline
                                      size='sm'
                                      showOverall={false}
                                      series={successRateSeries}
                                    />
                                  )}
                                  <div className='flex flex-col items-end gap-0.5 leading-tight'>
                                    {SHOW_CACHE_HIT_RATE && (
                                      <span className='text-muted-foreground whitespace-nowrap'>
                                        {t('Cache hit rate')}{' '}
                                        {showCacheHitRate ? (
                                          <span className='font-mono font-medium tabular-nums'>
                                            {formatUptimePct(cacheHitRate)}
                                          </span>
                                        ) : (
                                          <span>{t('Insufficient data')}</span>
                                        )}
                                      </span>
                                    )}
                                    <span className='text-muted-foreground whitespace-nowrap'>
                                      {t('Success rate')}{' '}
                                      <span
                                        className={cn(
                                          'font-mono font-medium tabular-nums',
                                          getSuccessRateTextClass(
                                            successRate ?? Number.NaN
                                          )
                                        )}
                                      >
                                        {formatUptimePct(
                                          successRate ?? Number.NaN
                                        )}
                                      </span>
                                    </span>
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                      {activeGroupDescriptions.length > 0 && (
                        <div className='bg-muted/20 flex flex-col gap-1.5 rounded-lg border px-3 py-2.5'>
                          {activeGroupDescriptions.map((entry) => (
                            <div
                              key={entry.group}
                              className='flex flex-col gap-0.5 text-xs sm:flex-row sm:items-baseline sm:gap-2'
                            >
                              <span className='shrink-0 font-medium'>
                                {entry.group}
                              </span>
                              <span className='text-muted-foreground min-w-0 break-words'>
                                {entry.description}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            {visibleModels.length > 0 ? (
              <PricingModelList
                models={visibleModels}
                priceRate={priceRate}
                usdExchangeRate={usdExchangeRate}
                selectedRatio={activeRatio}
                onModelClick={setSelectedModelName}
              />
            ) : (
              <Empty className='rounded-xl border'>
                <EmptyHeader>
                  <EmptyTitle>{t('No Models Found')}</EmptyTitle>
                  <EmptyDescription>
                    {t('No models match your current filters.')}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}

            <PelicanTestSection />
          </>
        )}

        {selectedModel && (
          <ModelDetailsDrawer
            open={Boolean(selectedModel)}
            onOpenChange={(open) => {
              if (!open) setSelectedModelName(null)
            }}
            model={selectedModel}
            groupRatio={groupRatio}
            usableGroup={usableGroup}
            endpointMap={
              endpointMap as Record<string, { path?: string; method?: string }>
            }
            autoGroups={autoGroups}
            priceRate={priceRate}
            usdExchangeRate={usdExchangeRate}
            tokenUnit='M'
            showRechargePrice
          />
        )}
      </PageTransition>
    </PublicLayout>
  )
}
