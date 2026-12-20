import type { TextFieldProps } from '@mui/material'
import { type FC, useMemo } from 'react'
import { type Control, type FieldPath, useController, type UseControllerProps, useWatch } from 'react-hook-form'
import { useControllerRulePresets } from '../../global/form/useControllerRulePresets'
import { TouchDeviceGuard } from '../../global/TouchDeviceGuard'
import type { SheetSortFilterForm } from '../SheetSortFilter'
import { FloatValueInputField } from './FloatValueInputField'
import { SheetFilterInternalLevelInputLongPressSlider } from './SheetFilterLevelInputLongPressSlider'
import { SheetFilterSection } from './SheetFilterSection'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { type LevelRange, sameLevelRange } from '../sheetDifficultyPreference'

const SheetFilterInternalLevelValueInput = <T extends SheetSortFilterForm>({
  label,
  name,
  control,
  onEdit,
  TextFieldProps,
  controllerProps,
}: {
  label: string
  name: FieldPath<T>
  control: Control<T>
  /** Called before a value the visitor entered is applied */
  onEdit?: () => void
  TextFieldProps?: TextFieldProps
  controllerProps?: Omit<UseControllerProps<T>, 'control' | 'name'>
}) => {
  const {
    field: { onChange, onBlur, value, ref },
    fieldState: { invalid, error },
  } = useController<T>({
    control,
    name,
    ...controllerProps,
  })
  const edit = (next: number) => {
    onEdit?.()
    onChange(next)
  }

  return (
    <div className="flex items-center gap-2 w-full md:w-auto">
      <FloatValueInputField
        onChange={edit}
        value={value as number}
        // rest props
        ref={ref}
        onBlur={onBlur}
        TextFieldProps={{
          variant: 'outlined',
          size: 'small',
          label,
          error: invalid,
          helperText: error?.message,
          ...TextFieldProps,
        }}
      />

      <TouchDeviceGuard renderOnlyOn="touch">
        <div aria-hidden="true" className="block md:hidden h-px w-full flex-1 bg-black/12 mx-2" />
      </TouchDeviceGuard>

      <TouchDeviceGuard renderOnlyOn="touch">
        <SheetFilterInternalLevelInputLongPressSlider value={value as number} onChange={edit} min={9} max={15} />
      </TouchDeviceGuard>
    </div>
  )
}

/**
 * The level range of the list. For a player with scores "Auto" sets it (`autoRange`, see autoSheetFilters): the
 * section then says so while the fields still show that range, and a value entered by hand takes over from Auto.
 */
export const SheetInternalLevelFilter: FC<{
  control: Control<SheetSortFilterForm>
  reset: () => void
  /** The range Auto set for this visitor, while the list follows Auto */
  autoRange?: LevelRange
  /** Called before a value the visitor entered is applied */
  onEdit?: () => void
}> = ({ control, reset, autoRange, onEdit }) => {
  const locale = useLocale()
  const shown = useWatch({ control, name: 'filters.internalLevelValue' })
  const rulePresets = useControllerRulePresets()
  const internalLevelValueBoundRules = useMemo(
    () => ({
      min: rulePresets.min(m.sheet_filter_internalLevelValue_min({}, { locale }), 0),
      max: rulePresets.max(m.sheet_filter_internalLevelValue_max({}, { locale }), 15),
    }),
    [rulePresets, locale],
  )

  return (
    <SheetFilterSection titleLeft={m.sheet_filter_internalLevelValue_title({}, { locale })} reset={reset}>
      <SheetFilterInternalLevelValueInput
        label={m.sheet_filter_internalLevelValue_min({}, { locale })}
        name="filters.internalLevelValue.min"
        control={control}
        onEdit={onEdit}
        controllerProps={{
          rules: internalLevelValueBoundRules,
        }}
        TextFieldProps={{
          className: 'md:max-w-36',
        }}
      />
      <SheetFilterInternalLevelValueInput
        label={m.sheet_filter_internalLevelValue_max({}, { locale })}
        name="filters.internalLevelValue.max"
        control={control}
        onEdit={onEdit}
        controllerProps={{
          rules: internalLevelValueBoundRules,
        }}
        TextFieldProps={{
          className: 'md:max-w-36',
        }}
      />
      {autoRange && sameLevelRange(shown, autoRange) && (
        <p className="m-0 w-full text-xs text-fg-2 text-pretty md:w-auto md:self-center">
          {m.sheet_filter_internalLevelValue_autoDescription({}, { locale })}
        </p>
      )}
    </SheetFilterSection>
  )
}