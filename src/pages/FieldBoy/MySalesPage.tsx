import React from 'react';
import MySalesView from '@/components/sales/MySalesView';

/* Field Boy — My Sales. Same shared view as Employee: every query is
   scoped to the logged-in user's own employee_id (see MySalesView). */
const MySalesPage: React.FC = () => <MySalesView />;

export default MySalesPage;
