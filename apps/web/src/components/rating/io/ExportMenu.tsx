import { Button, Divider, Menu } from '@mui/material'
import { type FC, useId, useState } from 'react'
import { ExportToCSVMenuItem } from './export/ExportToCSVMenuItem'
import { ExportToJSONMenuItem } from './export/ExportToJSONMenuItem'
import { ExportToKamaitachiMenuItem } from './export/ExportToKamaitachiMenuItem'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'

export const ExportMenu: FC = () => {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const open = Boolean(anchorEl)
  const locale = useLocale()
  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    setAnchorEl(event.currentTarget)
  }
  const handleClose = () => {
    setAnchorEl(null)
  }

  const id = useId()

  return (
    <>
      <Button
        id={`button-${id}`}
        aria-controls={open ? `menu-${id}` : undefined}
        aria-haspopup="true"
        aria-expanded={open ? 'true' : undefined}
        onClick={handleClick}
        variant="outlined"
      >
        {m.ratingCalculator_io_export_button({}, { locale })}
      </Button>

      <Menu
        id={`menu-${id}`}
        anchorEl={anchorEl}
        open={open}
        onClose={handleClose}
        MenuListProps={{
          'aria-labelledby': `button-${id}`,
          disabledItemsFocusable: true,
        }}
        variant="menu"
      >
        <ExportToJSONMenuItem onClose={handleClose} />
        <Divider />
        <ExportToCSVMenuItem onClose={handleClose} />
        <ExportToKamaitachiMenuItem onClose={handleClose} />
      </Menu>
    </>
  )
}