import WeatherNightIcon from 'mdi-react/WeatherNightIcon';
import WeatherSunnyIcon from 'mdi-react/WeatherSunnyIcon';
import React from 'react';
import { useThemeStore } from '../stores/theme-store';
import IconButton from './IconButton';

export default function ThemeToggle({ onBrand = false }: { onBrand?: boolean }) {
  const theme = useThemeStore((state) => state.theme);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);
  const Icon = theme === 'dark' ? WeatherSunnyIcon : WeatherNightIcon;
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <IconButton
      variant={onBrand ? 'ghost' : undefined}
      title={label}
      aria-label={label}
      onClick={toggleTheme}
    >
      <Icon aria-hidden="true" />
    </IconButton>
  );
}
