import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { Product } from './schemas/product.schema';
import { Variant } from './schemas/product-variant.schema';
import { ShippingRate } from './schemas/product-shipping.schema';
import { SyncProducer } from './jobs/sync.producer';
import {
  BpListResponse,
  BpListProduct,
} from './types/burger-print-catalog.type';
import { ProductMapper } from './mappers/product.mapper';

@Injectable()
export class BurgerprintsSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BurgerprintsSyncService.name);
  private readonly baseUrl: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly syncProducer: SyncProducer,
    @InjectModel(Product.name) private readonly productModel: Model<Product>,
    @InjectModel(Variant.name) private readonly variantModel: Model<Variant>,
    @InjectModel(ShippingRate.name) private readonly shippingModel: Model<ShippingRate>,
  ) {
    this.baseUrl = 'https://catalog-api.burgerprints.com';
  }

  async syncProductOnDemand(shortCode: string): Promise<boolean> {
    try {
      this.logger.log(`On-demand sync triggered for product: ${shortCode}`);
      const product = await this.productModel.findOne({ shortCode });
      if (!product) {
        this.logger.warn(`Product ${shortCode} not found in database for on-demand sync`);
        return false;
      }
      const aliasName = product.aliasName;
      if (!aliasName) {
        this.logger.warn(`Product ${shortCode} has no aliasName for on-demand sync`);
        return false;
      }

      // Fetch detail from V1 API
      const detailUrl = `${this.baseUrl}/api/v1/catalogsV2/alias/${encodeURIComponent(aliasName)}`;
      const response = await firstValueFrom(this.httpService.get<any>(detailUrl));
      const data = response.data?.data;
      if (!data) {
        this.logger.warn(`Failed to fetch detail for alias ${aliasName}`);
        return false;
      }

      // Update product general info
      const updateProductData = ProductMapper.fromApiDetail(data);
      await this.productModel.updateOne({ shortCode }, { $set: updateProductData });

      // Save variants
      if (data.baseSku && Array.isArray(data.baseSku)) {
        this.logger.log(`Syncing ${data.baseSku.length} variants for ${shortCode}...`);
        for (const sku of data.baseSku) {
          const variantData = ProductMapper.fromApiVariant(
            sku,
            shortCode,
            data.name,
            data.options,
          );
          await this.variantModel.updateOne(
            { sku: sku.sku },
            { $set: variantData },
            { upsert: true },
          );
        }
      }

      // Save shipping rates for each partner
      const partners = data.partners || [];
      this.logger.log(`Syncing shipping rates for ${partners.length} partners of ${shortCode}...`);
      for (const p of partners) {
        const shipUrl = `${this.baseUrl}/api/v1/catalogsV2/locations?shortCode=${encodeURIComponent(shortCode)}&partnerId=${encodeURIComponent(p.partner_id)}`;
        try {
          const shipResponse = await firstValueFrom(this.httpService.get<any>(shipUrl));
          const shipData = shipResponse.data?.data || shipResponse.data || [];
          for (const country of shipData) {
            if (country.details && Array.isArray(country.details)) {
              for (const detail of country.details) {
                const shipRateData = ProductMapper.fromApiShipping(
                  detail,
                  shortCode,
                  p.partner_id,
                  country,
                );
                await this.shippingModel.updateOne(
                  {
                    productShortCode: shortCode,
                    partnerId: p.partner_id,
                    countryCode: country.countryCode,
                    method: detail.name,
                  },
                  { $set: shipRateData },
                  { upsert: true },
                );
              }
            }
          }
        } catch (err) {
          this.logger.error(`Failed to sync shipping for ${shortCode} partner ${p.partner_id}: ${err.message}`);
        }
      }

      this.logger.log(`On-demand sync completed successfully for product: ${shortCode}`);
      return true;
    } catch (err) {
      this.logger.error(`On-demand sync failed for ${shortCode}: ${err.message}`);
      return false;
    }
  }

  async onApplicationBootstrap() {
    if (process.env.USE_IN_MEMORY_SERVICES === 'true') {
      try {
        const count = await this.productModel.countDocuments();
        if (count === 0) {
          this.logger.log('In-memory database is empty. Auto-triggering catalog list sync on startup...');
          this.fetchCatalogList().catch((err) => {
            this.logger.error('Auto-sync failed on startup', err);
          });
        }
      } catch (err) {
        this.logger.error('Failed to check database count on startup', err);
      }
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async handleCron() {
    this.logger.log('Starting scheduled cron sync for BurgerPrints catalog...');
    await this.fetchCatalogList();
  }

  async fetchCatalogList() {
    this.logger.log('Starting full catalog list sync...');
    let pageIndex = 1;
    const pageSize = 1000;
    let hasMore = true;
    let totalSynced = 0;

    while (hasMore) {
      this.logger.log(`Fetching page ${pageIndex}...`);
      try {
        const url = `${this.baseUrl}/api/v1/catalogsV2/search?pageSize=${pageSize}&pageIndex=${pageIndex}`;
        const response = await firstValueFrom(
          this.httpService.get<BpListResponse>(url),
        );
        const data = response.data;

        const products = data.data?.content || [];
        if (products.length === 0) {
          hasMore = false;
          break;
        }

        for (const item of products) {
          await this.upsertProduct(item);
          totalSynced++;

          // Enqueue the detail sync job
          await this.syncProducer.enqueueProductSync({
            shortCode: item.shortCode,
            aliasName: item.aliasName,
          });
        }

        if (products.length < pageSize) {
          hasMore = false;
        } else {
          pageIndex++;
        }
      } catch (error) {
        this.logger.error(`Error fetching page ${pageIndex}`, error);
        hasMore = false;
      }
    }

    this.logger.log(
      `Catalog list sync completed. Total synced: ${totalSynced}`,
    );
    return totalSynced;
  }

  private async upsertProduct(item: BpListProduct) {
    const mappedData = ProductMapper.fromApiList(item);
    await this.productModel.updateOne(
      { _id: item.id },
      { $set: mappedData },
      { upsert: true },
    );
  }
}
