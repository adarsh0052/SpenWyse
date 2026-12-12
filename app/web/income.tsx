import React from 'react';
import { Redirect } from 'expo-router';

// The mobile onboarding income screen is not part of the desktop workspace.
export default function WebIncomeRedirect() {
  return <Redirect href="/web/income-entry" />;
}
