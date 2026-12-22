import { NextRequest, NextResponse } from 'next/server';
import { getPortfolioOwner } from '@/server/owner';
import { getStore } from '@/server/store';

type RouteContext = {
  params: Promise<{ ticker: string }>;
};

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const { ticker } = await context.params;
    const normalizedTicker = ticker.trim().toUpperCase();

    if (!normalizedTicker) {
      return NextResponse.json({ error: 'Missing ticker.' }, { status: 400 });
    }

    const removed = await getStore().removeHoldings(getPortfolioOwner(), normalizedTicker);
    if (removed === 0) {
      return NextResponse.json({ error: `No holding found for ${normalizedTicker}.` }, { status: 404 });
    }

    return NextResponse.json({ ok: true, removed: normalizedTicker });
  } catch (error) {
    console.error('Could not remove holding:', error);
    return NextResponse.json({ error: 'Could not remove holding.' }, { status: 500 });
  }
}
