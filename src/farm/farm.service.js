const boom = require("@hapi/boom");
const { FarmEntity } = require("../db/entity/farm.entity");
const { BaseService } = require("../base/base.service");
const { AppDataSource } = require("../db/data-source");
const { FieldEntity } = require("../db/entity/field.entity");
const { getRepository, In } = require("typeorm");
const { FieldNVZMapper } = require("../constants/field-nvz-mapper");
const {
  FieldAbove300SeaLevelMapper,
} = require("../constants/field-above-300-sea-level-mapper");
const { CountryMapper } = require("../constants/country-mapper");
const {
  ProcessFieldsService,
} = require("../shared/process-fields-for-recommendations.service");
const { CountryEntity } = require("../db/entity/country.entity");
const {
  ProcessFutureManuresForWarnings,
} = require("../shared/process-future-warning-calculations-service");
const { FarmsNVZEntity } = require("../db/entity/farms-nvz.entity");
const {
  NutrientsLoadingLiveStocksEntity,
} = require("../db/entity/nutrients-loading-live-stocks-entity");
const {
  NutrientsLoadingFarmDetailsEntity,
} = require("../db/entity/nutrients-loading-farm-details-entity");
const {
  NutrientsLoadingManuresEntity,
} = require("../db/entity/nutrients-loading-manures-entity");
const { runWithDeadlockRetry } = require("../db/transactionRetry");
const { fieldCreateMethods } = require("../field/field-create.service");
const { SiteClassService } = require("../site-class/site-class.service");
const { GrassGrowthService } = require("../grass-growth-plan/grass-growth-plan.service");

class FarmService extends BaseService {
  constructor() {
    super(FarmEntity);
    this.repository = AppDataSource.getRepository(FarmEntity);
    this.nutrientsLoadingLiveStocksRepository = AppDataSource.getRepository(
      NutrientsLoadingLiveStocksEntity,
    );
    this.nutrientsLoadingFarmDetailsRepository = AppDataSource.getRepository(
      NutrientsLoadingFarmDetailsEntity,
    );
    this.nutrientsLoadingManuresRepository = AppDataSource.getRepository(
      NutrientsLoadingManuresEntity,
    );
    this.ProcessFieldsService = new ProcessFieldsService();
    this.ProcessFutureManuresForWarnings =
      new ProcessFutureManuresForWarnings();
  }
  async farmExistsByNameAndPostcode(
    farmName,
    postcode,
    OrganisationID,
    id = null,
  ) {
    return (
      (await this.farmCountByNameAndPostcode(
        farmName,
        postcode,
        OrganisationID,
        id,
      )) > 0
    );
  }

  async farmCountByNameAndPostcode(
    farmName,
    postcode,
    OrganisationID,
    id = null,
  ) {
    if (!farmName || !postcode) {
      throw boom.badRequest("Farm Name and Postcode are required");
    }
    const query = this.repository
      .createQueryBuilder("Farms")
      .where("Farms.Name = :name", { name: farmName.trim() })
      .andWhere("REPLACE(Farms.Postcode, ' ', '') = :postcode", {
        postcode: postcode.replaceAll(/\s+/g, ""),
      })
      .andWhere("Farms.OrganisationID = :OrganisationID", {
        OrganisationID,
      });

    if (id !== null) {
      query.andWhere("Farms.ID != :id", { id });
    }

    return query.getCount();
  }
  async deleteFarmAndRelatedEntities(farmId) {
    const farmToDelete = await this.repository.findOne({
      where: { ID: farmId },
    });
    if (farmToDelete == null) {
      throw boom.notFound(`Farm with ID ${farmId} not found`);
    }
    try {
      const storedProcedure = "EXEC dbo.spFarms_DeleteFarm @farmId = @0";
      await AppDataSource.query(storedProcedure, [farmId]);
    } catch (error) {
      console.error("Error deleting farm:", error);
      throw boom.internal("Error deleting farm");
    }
  }

  async createFarm(farm, userId) {
    try {
      return await AppDataSource.transaction(async (transactionalManager) => {
        const farmBody = farm.Farm;
        const farmNvzList = farm.FarmsNvz;

        const farmExists = await this.farmExistsByNameAndPostcode(
          farmBody.Name.trim(),
          farmBody.Postcode.trim(),
          farmBody.OrganisationID.trim(),
        );

        if (farmExists) {
          throw boom.badRequest(
            "Farm already exists with this Name and Postcode",
          );
        }

        const newFarm = await transactionalManager.save(FarmEntity, {
          ...farmBody,
          ...(farmBody.ID === 0 ? { ID: null } : {}),
          Name: farmBody.Name.trim(),
          Postcode: farmBody.Postcode.trim(),
          CreatedByID: userId,
          CreatedOn: new Date(),
        });

        const savedNVZ = await this.syncFarmNvz(
          transactionalManager,
          newFarm.ID,
          farmNvzList,
          userId,
        );

        return {
          Farm: newFarm,
          FarmsNVZ: savedNVZ,
        };
      });
    } catch (error) {
      console.log(error);
      throw error; // rethrow so controller handles it
    }
  }
  async getFarm(name, postcode) {
    const farm = await this.repository.findOne({
      where: {
        Name: name.trim(),
        Postcode: postcode.trim(),
      },
    });
    return farm;
  }

  async getFarmById(farmID) {
    try {
      const record = await this.repository
        .createQueryBuilder("farm")
        .leftJoin(CountryEntity, "country", "country.ID = farm.CountryID")
        .addSelect("country.RB209CountryID", "RB209CountryID")
        .where("farm.ID = :farmID", { farmID })
        .getRawAndEntities();

      if (!record.entities.length) {
        return null;
      }

      // attach RB209CountryID into farm record
      record.entities[0].Rb209CountryID = record.raw[0]?.RB209CountryID ?? null;

      return record.entities[0];
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  hasFarmWarningTriggerChanges(existingFarm, updatedFarmData) {
    const warningTriggerFields = ["NVZFields", "RegisteredOrganicProducer"];

    return warningTriggerFields.some(
      (field) =>
        updatedFarmData[field] !== undefined &&
        updatedFarmData[field] !== existingFarm[field],
    );
  }

  hasFieldRecommendationTriggerChanges(existingFarm, updatedFarmData) {
    const triggerFields = ["Rainfall", "NVZFields", "FieldsAbove300SeaLevel", "ClimateDataPostCode"];

    return triggerFields.some(
      (field) =>
        updatedFarmData[field] !== undefined &&
        updatedFarmData[field] !== existingFarm[field],
    );
  }

  hasFieldClassTriggerChanges(existingFarm, updatedFarmData) {
    const altitudeChanged =
      this.isPropertyValueChanged(
        updatedFarmData.FieldsAbove300SeaLevel,
        existingFarm.FieldsAbove300SeaLevel,
      ) && this.isValidFarmPropertyValue(updatedFarmData.FieldsAbove300SeaLevel);

    return altitudeChanged || this.isPropertyValueChanged(
      updatedFarmData.ClimateDataPostCode,
      existingFarm.ClimateDataPostCode,
    );
  }

  async syncFarmNvz(transactionalManager, farmId, farmNvzList, userId) {
    const nvzList = farmNvzList || [];
    // Get existing NVZ records for farm
    const existingNvzRecords = await transactionalManager.find(FarmsNVZEntity, {
      where: { FarmID: farmId },
    });
    const existingIds = existingNvzRecords.map((n) => n.ID);
    // Extract incoming IDs (only those that exist)
    const incomingIds = new Set(nvzList.filter((n) => n.ID).map((n) => n.ID));

    await nvzList.reduce(async (previousNvz, nvz) => {
      await previousNvz;
      if (nvz.ID) {
        // Update existing
        await transactionalManager.update(FarmsNVZEntity, nvz.ID, {
          NVZProgrammeID: nvz.NVZProgrammeID,
          NVZProgrammeName: nvz.NVZProgrammeName,
          ModifiedByID: userId,
          ModifiedOn: new Date(),
        });
      } else {
        // Insert new
        await transactionalManager.save(FarmsNVZEntity, {
          NVZProgrammeID: nvz.NVZProgrammeID,
          NVZProgrammeName: nvz.NVZProgrammeName,
          FarmID: farmId,
          CreatedByID: userId,
          CreatedOn: new Date(),
        });
      }
    }, Promise.resolve());

    /* ---------- DELETE MISSING ---------- */

    const idsToDelete = existingIds.filter((id) => !incomingIds.has(id));

    if (idsToDelete.length > 0) {
      await transactionalManager.delete(FarmsNVZEntity, idsToDelete);
    }

    // Return updated NVZ list
    return transactionalManager.find(FarmsNVZEntity, {
      where: { FarmID: farmId },
    });
  }

  isPropertyValueChanged(updatedValue, existingValue) {
    return updatedValue !== undefined && updatedValue !== existingValue;
  }

  isValidFarmPropertyValue(value) {
    return value === 0 || value === 2;
  }

  convertFarmPropertyToFieldValue(value) {
    return value === 0 ? 0 : 1;
  }

  updateFieldAbove300SeaLevel(updateFields, fieldsAbove300Changed, updatedFarmData) {
    if (!fieldsAbove300Changed || !this.isValidFarmPropertyValue(updatedFarmData.FieldsAbove300SeaLevel)) {
      return;
    }
    updateFields.IsAbove300SeaLevel = this.convertFarmPropertyToFieldValue(updatedFarmData.FieldsAbove300SeaLevel);
  }

  updateFieldNVZ(updateFields, nvzFieldsChanged, updatedFarmData) {
    if (!nvzFieldsChanged || !this.isValidFarmPropertyValue(updatedFarmData.NVZFields)) {
      return;
    }
    updateFields.IsWithinNVZ = this.convertFarmPropertyToFieldValue(updatedFarmData.NVZFields);
  }

  buildFieldUpdateData(fieldsAbove300Changed, nvzFieldsChanged, updatedFarmData, userId) {
    const updateFields = {};
    this.updateFieldAbove300SeaLevel(updateFields, fieldsAbove300Changed, updatedFarmData);
    this.updateFieldNVZ(updateFields, nvzFieldsChanged, updatedFarmData);

    if (Object.keys(updateFields).length > 0) {
      updateFields.ModifiedByID = userId;
      updateFields.ModifiedOn = new Date();
    }

    return updateFields;
  }

  async updateFieldPropertiesByFarmChanges(transactionalManager, farmId, existingFarm, updatedFarmData, userId) {
    const fieldsAbove300Changed = this.isPropertyValueChanged(updatedFarmData.FieldsAbove300SeaLevel, existingFarm.FieldsAbove300SeaLevel);
    const nvzFieldsChanged = this.isPropertyValueChanged(updatedFarmData.NVZFields, existingFarm.NVZFields);

    if (!fieldsAbove300Changed && !nvzFieldsChanged) {
      return;
    }

    const fieldRepository = transactionalManager.getRepository(FieldEntity);
    const fields = await fieldRepository.find({
      where: { FarmID: farmId },
    });

    await fields.reduce(async (previousField, field) => {
      await previousField;
      const updateFields = this.buildFieldUpdateData(fieldsAbove300Changed, nvzFieldsChanged, updatedFarmData, userId);

      if (Object.keys(updateFields).length > 0) {
        await fieldRepository.update(field.ID, updateFields);
      }
    }, Promise.resolve());
  }

  async updateFieldExtensionsForFarmChanges(transactionalManager, farmId, request) {
    const fields = await transactionalManager.find(FieldEntity, {
      where: { FarmID: farmId },
    });
    if (!fields.length) {
      return;
    }

    const classServices = {
      siteClassService: new SiteClassService(),
      grassGrowthService: new GrassGrowthService(),
    };
    await fields.reduce(
      (previous, field) => previous.then(() =>
        fieldCreateMethods.saveFieldExtension.call(
          classServices, transactionalManager, field.ID, request, true,
        ),
      ),
      Promise.resolve(),
    );
  }

  async updateFarm(updatedFarmAndNvzData, userId, farmId, request) {
    let shouldProcessFieldRecommendations = false, shouldProcessFarmWarnings = false;
    const result = await runWithDeadlockRetry(() =>
      AppDataSource.transaction(async (transactionalManager) => {
        const existingFarm = await transactionalManager.findOne(FarmEntity, {
          where: { ID: farmId },
        });
        if (!existingFarm) { throw boom.notFound(`Farm with ID ${farmId} not found`) }
        const updatedFarmData = updatedFarmAndNvzData.Farm, farmNvzList = updatedFarmAndNvzData.FarmsNvz;
        const { ID, FullAddress,
          EncryptedFarmId, CreatedByID,
          CreatedOn, ...updateData
        } = updatedFarmData;
        const farmCount = await this.farmCountByNameAndPostcode(updateData.Name, updateData.Postcode,
          existingFarm.OrganisationID, farmId);
        if (farmCount > 0) {
          throw boom.badRequest("Farm already exists with this Name and Postcode");
        }
        const updatedNvz = await this.syncFarmNvz(transactionalManager, farmId,
          farmNvzList, userId
        );
        const updateResult = await transactionalManager.update(FarmEntity,
          farmId,
          {
            ...updateData,
            ModifiedByID: userId,
            ModifiedOn: new Date(),
          },
        );
        if (updateResult.affected === 0) {
          console.log(`Farm with ID ${farmId} not found`);
        }
        await this.updateFieldPropertiesByFarmChanges(transactionalManager, farmId, existingFarm, updatedFarmData, userId);
        if (this.hasFieldClassTriggerChanges(existingFarm, updatedFarmData)) {
          await this.updateFieldExtensionsForFarmChanges(transactionalManager, farmId, request);
        }
        if (this.hasFieldRecommendationTriggerChanges(existingFarm, updatedFarmData)) {
          shouldProcessFieldRecommendations = true;
        }
        if (this.hasFarmWarningTriggerChanges(existingFarm, updatedFarmData)) { shouldProcessFarmWarnings = true }
        const updatedFarm = await transactionalManager.findOne(FarmEntity, {
          where: { ID: farmId },
        });
        return { updatedFarm: updatedFarm, farmNvz: updatedNvz };
      }),
    );
    if (shouldProcessFieldRecommendations) {
      this.ProcessFieldsService.processFieldsForRecommendation(
        farmId, request, userId
      ).catch((error) => {
        console.error(
          `Error processing field recommendations for farm ${farmId}:`,
          error,
        );
      });
    }
    if (shouldProcessFarmWarnings) {
      this.ProcessFutureManuresForWarnings.processWarningsByFarm(farmId, userId).catch((error) => {
        console.error(
          `Error processing warning recalculation for farm ${farmId}:`,
          error,
        );
      });
    }
    return result;
  }

  updateLatestDates(latestDatesByYear, records, yearSelector) {
    for (const record of records) {
      const year = yearSelector(record);
      const currentDate = record.ModifiedOn || record.CreatedOn;

      if (year !== null && year !== undefined && currentDate) {
        const existingDate = latestDatesByYear.get(year);

        if (!existingDate || currentDate > existingDate) {
          latestDatesByYear.set(year, currentDate);
        }
      }
    }
  }

  formatDate(date) {
    if (!date) {
      return null;
    }

    return date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  async getLastUpdatedDates(farmId, years) {
    const liveStocks = await this.nutrientsLoadingLiveStocksRepository.find({
      where: {
        FarmID: farmId,
        CalendarYear: In(years),
      },
      select: {
        CalendarYear: true,
        CreatedOn: true,
        ModifiedOn: true,
      },
    });

    const farmDetails = await this.nutrientsLoadingFarmDetailsRepository.find({
      where: {
        FarmID: farmId,
        CalendarYear: In(years),
      },
      select: {
        CalendarYear: true,
        TotalFarmed: true,
        CreatedOn: true,
        ModifiedOn: true,
      },
    });

    const manures = await this.nutrientsLoadingManuresRepository.find({
      where: {
        FarmID: farmId,
      },
      select: {
        ManureDate: true,
        CreatedOn: true,
        ModifiedOn: true,
      },
    });

    const latestDatesByYear = new Map();

    this.updateLatestDates(
      latestDatesByYear,
      liveStocks,
      (record) => record.CalendarYear,
    );

    this.updateLatestDates(
      latestDatesByYear,
      farmDetails.filter((record) => record.TotalFarmed !== null),
      (record) => record.CalendarYear,
    );

    this.updateLatestDates(
      latestDatesByYear,
      manures.filter((record) =>
        years.includes(new Date(record.ManureDate).getFullYear()),
      ),
      (record) => new Date(record.ManureDate).getFullYear(),
    );

    return years.map((year) => ({
      Year: year,
      LastUpdatedDate: this.formatDate(latestDatesByYear.get(year) || null),
    }));
  }
}

module.exports = { FarmService };
