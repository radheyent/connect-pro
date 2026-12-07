import React from 'react';
import MySalesView from '@/components/sales/MySalesView';

/* Employee — My Sales. Same shared view as Field Boy: every query is
   scoped to the logged-in user's own employee_id (see MySalesView). */
const MySalesPage: React.FC = () => <MySalesView />;

export default MySalesPage;
