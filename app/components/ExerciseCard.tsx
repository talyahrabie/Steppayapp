import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';

interface ExerciseCardProps {
  title: string;
  description: string;
  duration: number;
  difficulty: string;
  imageUrl?: string;
  category: string;
  /** Completed today — shows a check chip on the card. */
  completed?: boolean;
  onStart: () => void;
}

const getCategoryIcon = (category: string): keyof typeof Ionicons.glyphMap => {
  switch (category.toLowerCase()) {
    case 'exercises':
      return 'fitness';
    case 'relaxation':
      return 'leaf';
    case 'nutrition':
      return 'nutrition';
    case 'remembrances':
      return 'book';
    default:
      return 'body';
  }
};

const getCategoryColor = (category: string): string => {
  switch (category.toLowerCase()) {
    case 'exercises':
      return '#4A90E2';
    case 'relaxation':
      return '#26A69A';
    case 'nutrition':
      return '#FFA726';
    case 'remembrances':
      return '#9575CD';
    default:
      return '#78909C';
  }
};

const ExerciseCard: React.FC<ExerciseCardProps> = ({
  title,
  description,
  duration,
  difficulty,
  imageUrl,
  category,
  completed,
  onStart,
}) => {
  const { colors, t, language } = useApp();
  const isAr = language === 'ar';
  const categoryColor = getCategoryColor(category);
  const categoryIcon = getCategoryIcon(category);
  const [imageFailed, setImageFailed] = useState(false);
  const [lastImageUrl, setLastImageUrl] = useState(imageUrl);
  if (imageUrl !== lastImageUrl) {
    setLastImageUrl(imageUrl);
    setImageFailed(false);
  }

  return (
    <View style={[styles.card, { backgroundColor: colors.card }]}>
      {/* Image (remote; a dead URL degrades to a category panel,
          never a blank white card — 2026-12-21 phone test) */}
      {imageUrl && !imageFailed ? (
        <Image
          source={{ uri: imageUrl }}
          style={styles.image}
          resizeMode="cover"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <View style={[styles.image, styles.imageFallback, { backgroundColor: `${categoryColor}30` }]}>
          <Ionicons name={categoryIcon} size={44} color={categoryColor} />
        </View>
      )}

      {/* Content */}
      <View style={styles.content}>
        <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
          <View
            style={[
              styles.iconContainer,
              {
                backgroundColor: `${categoryColor}20`,
                marginRight: isAr ? 0 : 12,
                marginLeft: isAr ? 12 : 0,
              },
            ]}
          >
            <Ionicons name={categoryIcon} size={20} color={categoryColor} />
          </View>
          <View style={styles.titleContainer}>
            <Text style={[styles.title, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{title}</Text>
            <Text
              style={[styles.description, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}
              numberOfLines={2}
            >
              {description}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.startButton, { backgroundColor: `${categoryColor}22` }]}
            onPress={onStart}
            accessibilityLabel={`${t('exercise_start')} ${title}`}
          >
            <Text style={[styles.startText, { color: categoryColor }]}>{t('exercise_start')}</Text>
            <Ionicons name="play-circle" size={24} color={categoryColor} />
          </TouchableOpacity>
        </View>

        {/* Meta info */}
        <View
          style={[
            styles.meta,
            { borderTopColor: colors.border, flexDirection: isAr ? 'row-reverse' : 'row' },
          ]}
        >
          <View style={[styles.metaItem, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
            <Ionicons name="time-outline" size={14} color={colors.subText} />
            <Text style={[styles.metaText, { color: colors.subText }]}>
              {duration} {t('exercise_min')}
            </Text>
          </View>
          <View style={[styles.metaItem, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
            <Ionicons name="speedometer-outline" size={14} color={colors.subText} />
            <Text style={[styles.metaText, { color: colors.subText }]}>{difficulty}</Text>
          </View>
          {completed && (
            <View style={[styles.metaItem, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
              <Ionicons name="checkmark-circle" size={14} color="#4CAF50" />
              <Text style={[styles.metaText, { color: '#4CAF50' }]}>{t('act_session_done')}</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    marginVertical: 8,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 4,
  },
  image: {
    width: '100%',
    height: 160,
  },
  imageFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  titleContainer: {
    flex: 1,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  description: {
    fontSize: 13,
    color: '#666666',
    lineHeight: 18,
  },
  startButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 4,
  },
  startText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4CAF50',
  },
  meta: {
    flexDirection: 'row',
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F0F0F0',
    gap: 16,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontSize: 12,
    color: '#888888',
    textTransform: 'capitalize',
  },
});

export default ExerciseCard;
