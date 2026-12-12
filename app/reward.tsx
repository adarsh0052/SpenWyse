import { COLORS } from '../constants/colors';
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  Alert,
} from "react-native";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../services/supabase";

export default function RewardScreen() {
  const [snapshot, setSnapshot] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [startingFresh, setStartingFresh] = useState(false);

  useEffect(() => {
    fetchSnapshot();
  }, []);

  const fetchSnapshot = async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) return;

      const { data, error } = await supabase
        .from("monthly_snapshots")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", {
          ascending: false,
        })
        .limit(1)
        .maybeSingle();

      if (error) {
        console.log("SNAPSHOT FETCH ERROR", error);
        return;
      }

      setSnapshot(data);
    } catch (err) {
      console.log(err);
    } finally {
      setLoading(false);
    }
  };

  const startFresh = async () => {
    if (startingFresh) return;
    setStartingFresh(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setStartingFresh(false);
      router.replace('/login');
      return;
    }

    const { error: profileError } = await supabase
      .from('profiles')
      .update({
        current_month_spent: 0,
        reward_pending: false,
      })
      .eq('id', user.id);
    if (profileError) {
      setStartingFresh(false);
      Alert.alert('Could not start a fresh month', 'Your month has not been reset yet. Try again.');
      return;
    }

    router.replace('/(tabs)');
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <SafeAreaView style={styles.content}>
          <ActivityIndicator
            size="large"
            color={COLORS.primary}
          />
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.content}>
        <Text style={styles.title}>
          🎉 Month Complete
        </Text>

        <Text style={styles.subtitle}>
          Here’s how you did this month. Spending resets for the new month; your savings goals and their balances carry forward.
        </Text>

        {snapshot && (
          <View style={styles.statsContainer}>

            <View style={styles.statCard}>
              <Text style={styles.statLabel}>
                Monthly Income
              </Text>
              <Text style={styles.statValue}>
                ₹{Number(snapshot.income).toLocaleString()}
              </Text>
            </View>

            <View style={styles.statCard}>
              <Text style={styles.statLabel}>
                Total Spent
              </Text>
              <Text style={styles.statValue}>
                ₹{Number(snapshot.spent).toLocaleString()}
              </Text>
            </View>

            <View style={styles.statCard}>
              <Text style={styles.statLabel}>
                Toward Savings Goals
              </Text>
              <Text style={styles.statValue}>
                ₹{Number(snapshot.locked).toLocaleString()}
              </Text>
            </View>

            <View style={styles.statCard}>
              <Text style={styles.statLabel}>
                Total Saved
              </Text>
              <Text style={styles.savedValue}>
                ₹{Number(snapshot.saved).toLocaleString()}
              </Text>
            </View>

          </View>
        )}

        <Pressable
          style={[styles.button, startingFresh && { opacity: 0.65 }]}
          onPress={startFresh}
          disabled={startingFresh}
        >
          <Text style={styles.buttonText}>
            {startingFresh ? 'Starting fresh…' : 'Start Fresh'}
          </Text>
        </Pressable>
      </SafeAreaView>
    </View>
  );
}
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F6F5F0",
  },

  content: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },

  title: {
    fontSize: 34,
    fontWeight: "700",
    textAlign: "center",
    color: COLORS.primary,
  },

  subtitle: {
    marginTop: 10,
    textAlign: "center",
    color: "#6C7975",
    fontSize: 14,
    lineHeight: 21,
  },

  statsContainer: {
    marginTop: 32,
    gap: 12,
  },

  statCard: {
    backgroundColor: "#FFFFFF",
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#E2E7E3",
  },

  statLabel: {
    color: "#6C7975",
    fontSize: 14,
  },

  statValue: {
    color: "#202C2A",
    fontSize: 24,
    fontWeight: "700",
    marginTop: 6,
  },

  savedValue: {
    color: COLORS.primary,
    fontSize: 24,
    fontWeight: "700",
    marginTop: 6,
  },

  button: {
    marginTop: 32,
    backgroundColor: COLORS.primary,
    padding: 18,
    borderRadius: 16,
  },

  buttonText: {
    color: "#FFFFFF",
    textAlign: "center",
    fontSize: 16,
    fontWeight: "600",
  },
});
