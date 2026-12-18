import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { FamilyPassPage } from './pages/FamilyPassPage.js';
import { HomePage } from './pages/HomePage.js';
import { StaffCampaignDetailPage } from './pages/StaffCampaignDetailPage.js';
import { StaffFollowUpsPage } from './pages/StaffFollowUpsPage.js';
import { NotificationsPage } from './pages/NotificationsPage.js';
import { RecoveriesPage } from './pages/RecoveriesPage.js';
import { StaffLayout } from './pages/StaffLayout.js';
import { StaffHomePage, StaffNoticeNewPage } from './pages/StaffPages.js';
import { StaffPickupPage } from './pages/StaffPickupPage.js';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/staff" element={<StaffLayout />}>
          <Route index element={<StaffHomePage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="recoveries" element={<RecoveriesPage />} />
          <Route path="follow-ups" element={<StaffFollowUpsPage />} />
          <Route path="notices/new" element={<StaffNoticeNewPage />} />
          <Route path="campaigns/:id" element={<StaffCampaignDetailPage />} />
          <Route path="campaigns/:id/pickup" element={<StaffPickupPage />} />
        </Route>
        <Route path="/pass" element={<FamilyPassPage />} />
        <Route path="/pass/sample" element={<FamilyPassPage key="sample" sample />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
