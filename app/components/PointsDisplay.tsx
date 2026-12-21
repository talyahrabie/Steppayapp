import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { pointsLabel } from '../../lib/format';
import { isBoostActive } from '../../lib/perks';

interface PointsDisplayProps {
  points: number;
  label?: string;
  size?: 'small' | 'medium' | 'large';
  showIcon?: boolean;
}

const PointsDisplay: React.FC<PointsDisplayProps> = ({
  points,
  label = 'Daily Points',
  size = 'medium',
  showIcon = true,
}) => {
  const { colors, language, perks, t } = useApp();
  const boostActive = isBoostActive(perks.boostUntil);
  const sizes = {
    small: { points: 16, label: 11, icon: 16 },
    medium: { points: 22, label: 13, icon: 20 },
    large: { points: 28, label: 15, icon: 24 },
  };

  const currentSize = sizes[size];

  return (
    <View style={styles.container}>
      {showIcon && (
        <View style={styles.iconContainer}>
          <Ionicons name="leaf" size={currentSize.icon} color="#4CAF50" />
        </View>
      )}
      <View style={styles.textContainer}>
        <Text style={[styles.points, { fontSize: currentSize.points }]}>
          +{pointsLabel(points, language)}
        </Text>
        <Text style={[styles.label, { fontSize: currentSize.label, color: colors.subText }]}>{label}</Text>
        {boostActive && (
          <View style={styles.boostChip}>
            <Ionicons name="flash" size={11} color="#FFF" />
            <Text style={styles.boostText}>{t('perk_boost')}</Text>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  iconContainer: {
    marginRight: 8,
  },
  textContainer: {
    alignItems: 'flex-start',
  },
  points: {
    fontWeight: '700',
    color: '#4CAF50',
  },
  label: {
    color: '#888888',
    marginTop: 2,
  },
  boostChip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: '#F5A623', borderRadius: 999,
    paddingHorizontal: 8, paddingVertical: 2, marginTop: 4,
  },
  boostText: { color: '#FFF', fontSize: 10, fontWeight: '800' },
});

export default PointsDisplay;
