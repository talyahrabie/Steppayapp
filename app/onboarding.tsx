import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Dimensions,
  TouchableOpacity,
  FlatList,
  Animated,
  Image,
  useWindowDimensions,
  type ImageSourcePropType, StatusBar } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { ONBOARDING_SEEN_KEY } from '../lib/config';
import { useApp } from './context/AppContext';

const { width, height } = Dimensions.get('window');

interface OnboardingSlide {
  id: string;
  /** i18n keys (ob1_title/ob1_desc … ob4_title/ob4_desc, EN+AR). */
  titleKey: string;
  descKey: string;
  image: ImageSourcePropType;
  /** Accent gradient kept for the Next/Get Started button. */
  colors: [string, string];
}

const slides: OnboardingSlide[] = [
  {
    id: '1',
    titleKey: 'ob1_title',
    descKey: 'ob1_desc',
    image: require('../assets/img/onboarding/ob-steps.jpg'),
    colors: ['#4A90E2', '#357ABD'],
  },
  {
    id: '2',
    titleKey: 'ob2_title',
    descKey: 'ob2_desc',
    image: require('../assets/img/onboarding/ob-rewards.jpg'),
    colors: ['#4CAF50', '#388E3C'],
  },
  {
    id: '3',
    titleKey: 'ob3_title',
    descKey: 'ob3_desc',
    image: require('../assets/img/onboarding/ob-listen.jpg'),
    colors: ['#9B59B6', '#8E44AD'],
  },
  {
    id: '4',
    titleKey: 'ob4_title',
    descKey: 'ob4_desc',
    image: require('../assets/img/onboarding/ob-azkar.jpg'),
    colors: ['#26A69A', '#00897B'],
  },
];

export default function OnboardingScreen() {
  const { t, colors, language } = useApp();
  const isAr = language === 'ar';
  const { height: windowHeight } = useWindowDimensions();
  // Short screens: shrink the artwork so dots + CTA always fit
  // (2026-12-21 audit — fixed heights pushed the CTA off-screen).
  const imageHeight = Math.min(420, Math.max(220, windowHeight * 0.42));
  const [currentIndex, setCurrentIndex] = useState(0);
  const flatListRef = useRef<FlatList>(null);
  const scrollX = useRef(new Animated.Value(0)).current;

  /** Mark onboarding as seen (persisted) and route by session state. */
  const completeOnboarding = async () => {
    try {
      await AsyncStorage.setItem(ONBOARDING_SEEN_KEY, 'true');
    } catch (e) {
      // A storage failure must not make the tap dead: route onward
      // anyway (the gate re-reads storage and will simply show
      // onboarding again next launch if the write truly failed).
      console.log('Saving onboarding flag failed:', e);
    }
    try {
      const { data } = await supabase.auth.getSession();
      router.replace(data.session ? '/(tabs)/home' : '/login');
    } catch {
      router.replace('/login');
    }
  };

  const handleNext = () => {
    if (currentIndex < slides.length - 1) {
      flatListRef.current?.scrollToIndex({ index: currentIndex + 1 });
      setCurrentIndex(currentIndex + 1);
    } else {
      completeOnboarding();
    }
  };

  const handleSkip = () => {
    completeOnboarding();
  };

  const renderSlide = ({ item, index }: { item: OnboardingSlide; index: number }) => (
    <View style={styles.slide}>
      <Image
        source={item.image}
        style={[styles.slideImage, { height: imageHeight }]}
        resizeMode="cover"
      />
      <Text style={[styles.title, { color: colors.text }]}>{t(item.titleKey)}</Text>
      <Text style={[styles.description, { color: colors.subText }]}>
        {t(item.descKey)}
      </Text>
    </View>
  );

  const renderDots = () => (
    <View style={styles.dotsContainer}>
      {slides.map((_, index) => {
        const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
        const dotWidth = scrollX.interpolate({
          inputRange,
          outputRange: [8, 24, 8],
          extrapolate: 'clamp',
        });
        const opacity = scrollX.interpolate({
          inputRange,
          outputRange: [0.3, 1, 0.3],
          extrapolate: 'clamp',
        });

        return (
          <Animated.View
            key={index}
            style={[
              styles.dot,
              { width: dotWidth, opacity, backgroundColor: colors.icon },
            ]}
          />
        );
      })}
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
      {/* Skip Button */}
      <TouchableOpacity
        style={[styles.skipButton, isAr ? { left: 20, right: undefined } : { right: 20 }]}
        onPress={handleSkip}
      >
        <Text style={[styles.skipText, { color: colors.subText }]}>{t('ob_skip')}</Text>
      </TouchableOpacity>

      {/* Slides */}
      <FlatList
        ref={flatListRef}
        data={slides}
        renderItem={renderSlide}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { x: scrollX } } }],
          { useNativeDriver: false }
        )}
        onMomentumScrollEnd={(e) => {
          const index = Math.min(
            slides.length - 1,
            Math.max(0, Math.round(e.nativeEvent.contentOffset.x / width))
          );
          setCurrentIndex(index);
        }}
        onScrollToIndexFailed={(info) => {
          flatListRef.current?.scrollToOffset({
            offset: info.index * width,
            animated: true,
          });
        }}
      />

      {/* Dots */}
      {renderDots()}

      {/* Next Button */}
      <TouchableOpacity style={styles.nextButton} onPress={handleNext}>
        <LinearGradient
          colors={(slides[currentIndex] ?? slides[0]).colors}
          style={styles.nextGradient}
        >
          <Text style={styles.nextText}>
            {currentIndex === slides.length - 1 ? t('ob_start') : t('ob_next')}
          </Text>
          <Ionicons
            name={isAr ? 'arrow-back' : 'arrow-forward'}
            size={20}
            color="#FFFFFF"
          />
        </LinearGradient>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  skipButton: {
    position: 'absolute',
    top: 60,
    right: 20,
    zIndex: 10,
    padding: 8,
  },
  skipText: {
    fontSize: 16,
    fontWeight: '500',
    color: '#888888',
  },
  slide: {
    width,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
    paddingTop: 72,
  },
  slideImage: {
    width: width - 80,
    borderRadius: 24,
    marginBottom: 36,
    backgroundColor: '#E0E0E0',
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#1A1A1A',
    textAlign: 'center',
    marginBottom: 16,
  },
  description: {
    fontSize: 16,
    color: '#666666',
    textAlign: 'center',
    lineHeight: 24,
  },
  dotsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 40,
  },
  dot: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#4A90E2',
    marginHorizontal: 4,
  },
  nextButton: {
    marginHorizontal: 40,
    marginBottom: 60,
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 6,
  },
  nextGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
    gap: 8,
  },
  nextText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
