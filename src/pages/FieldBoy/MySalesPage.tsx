import React from 'react';
import FieldBoyClosedSalesView from '@/components/sales/FieldBoyClosedSalesView';

/* Field Boy — My Closed Sales. FRESH separate view, built only
   for field boys: only the sales HE CLOSED (Closed By = his
   own name). It does NOT use the employee "My Sales" view
   (MySalesView) — that stays 100% untouched for employees.
   Heading: "My Closed Sales". */
const MySalesPage: React.FC = () => <FieldBoyClosedSalesView />;

export default MySalesPage;
