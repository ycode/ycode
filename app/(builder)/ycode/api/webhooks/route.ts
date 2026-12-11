import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import {
  getAllWebhooks,
  createWebhook,
  type CreateWebhookData,
  type WebhookEventType,
} from '@/lib/repositories/webhookRepository';
import { parseWebhookUrl } from '@/lib/services/webhookService';

/**
 * GET /ycode/api/webhooks
 * List all webhooks
 */
export async function GET() {
  try {
    const webhooks = await getAllWebhooks();
    return NextResponse.json({ data: webhooks });
  } catch (error) {
    console.error('Error fetching webhooks:', error);
    return NextResponse.json(
      { error: 'Failed to fetch webhooks' },
      { status: 500 }
    );
  }
}

/**
 * POST /ycode/api/webhooks
 * Create a new webhook
 *
 * Body: { name: string, url: string, events: string[], secret?: string, generateSecret?: boolean }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { name, url, events, secret, generateSecret, filters } = body;

    // Validation
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json(
        { error: 'Name is required' },
        { status: 400 }
      );
    }

    if (!url || typeof url !== 'string') {
      return NextResponse.json(
        { error: 'URL is required' },
        { status: 400 }
      );
    }

    if (!parseWebhookUrl(url.trim())) {
      return NextResponse.json(
        { error: 'Webhook URL must be a public http(s) address' },
        { status: 400 }
      );
    }

    if (!events || !Array.isArray(events) || events.length === 0) {
      return NextResponse.json(
        { error: 'At least one event type is required' },
        { status: 400 }
      );
    }

    // Generate secret if requested
    let webhookSecret = secret;
    if (generateSecret && !secret) {
      webhookSecret = randomBytes(32).toString('hex');
    }

    const webhookData: CreateWebhookData = {
      name: name.trim(),
      url: url.trim(),
      events: events as WebhookEventType[],
      secret: webhookSecret,
      filters: filters || null,
    };

    const webhook = await createWebhook(webhookData);

    // Return the webhook with the secret (only shown once if generated)
    return NextResponse.json({
      data: {
        ...webhook,
        // Include the plain secret only on creation if it was generated
        generated_secret: generateSecret ? webhookSecret : undefined,
      },
    }, { status: 201 });
  } catch (error) {
    console.error('Error creating webhook:', error);
    return NextResponse.json(
      { error: 'Failed to create webhook' },
      { status: 500 }
    );
  }
}
