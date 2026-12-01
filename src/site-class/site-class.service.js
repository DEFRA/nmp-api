const { AppDataSource } = require("../db/data-source");
const { BaseService } = require("../base/base.service");
const { FieldEntity } = require("../db/entity/field.entity");
const { FarmEntity } = require("../db/entity/farm.entity");
const RB209GrassService = require("../vendors/rb209/grass/grass.service");
const {
  FieldAboveOrBelowSeaLevelMapper,
} = require("../constants/field-is-above-sea-level");
const MannerRainfallPostApplicationService = require("../vendors/manner/rainfall-post-application/rainfall-post-application.service");

class SiteClassService extends BaseService {
  constructor() {
    super();
    this.fieldRepository = AppDataSource.getRepository(FieldEntity);
    this.farmRepository = AppDataSource.getRepository(FarmEntity);
    this.grassService = new RB209GrassService();
    this.mannerRainfallService = new MannerRainfallPostApplicationService();
  }

  async getSiteClassIdByFieldId(fieldIds, request) {
    return AppDataSource.transaction(async (transactionalManager) => {
      const results = [];

      await fieldIds.reduce(async (previousField, fieldId) => {
        await previousField;
        const fieldResult = await this.calculateSiteClassIdByFieldId(
          fieldId,
          request,
          transactionalManager,
        );

        results.push(fieldResult);
      }, Promise.resolve());

      return results;
    });
  }

  async calculateSiteClassIdByFieldId(
    fieldId,
    request,
    transactionalManager,
    fieldRelatedData = null,
  ) {

    const field = await this.getFieldById(fieldId, transactionalManager);
    if (!field) {
      return { fieldId, error: "Field not found" };
    }

    const farm = await this.getFarmByField(field, transactionalManager);
    if (!farm) {
      return { fieldId, error: "Farm not found for this field" };
    }

    const soilTypeId = this.getSoilTypeId(field, fieldRelatedData);
    if (soilTypeId === null) {
      return { fieldId, error: "Soil type not found for this field" };
    }

    const altitude = this.getAltitude(field, fieldRelatedData);
    const rainfall = await this.getRainfall(farm, fieldRelatedData, request);

    if (rainfall === null || rainfall === undefined) {
      return { fieldId, error: "Rainfall not found for this field" };
    }

    const siteClassData = await this.grassService.getData(
      `Grass/SiteClassId/${soilTypeId}/${rainfall}/${altitude}`,
      request,
    );

    return {
      ...(typeof siteClassData === "number"
        ? { siteClassId: siteClassData }
        : siteClassData),
      fieldId,
    };

  }

  async getFieldById(fieldId, transactionalManager) {
    return transactionalManager.findOne(FieldEntity, {
      where: { ID: fieldId },
    });
  }

  async getFarmByField(field, transactionalManager) {
    return transactionalManager.findOne(FarmEntity, {
      where: { ID: field.FarmID },
    });
  }

  getSoilTypeId(field, fieldRelatedData) {
    return fieldRelatedData?.soilTypeId ?? field.SoilTypeID;
  }

  getAltitude(field,fieldRelatedData) {
    return (
      fieldRelatedData?.altitude ??
      (field.IsAbove300SeaLevel
        ? FieldAboveOrBelowSeaLevelMapper.ABOVETHREEHUNDRED
        : FieldAboveOrBelowSeaLevelMapper.BELOWTHREEHUNDRED)
    );
  }

  async getRainfall(farm, fieldRelatedData, request) {
    let summerRainfall =
      fieldRelatedData?.summerRainfall ??
      await this.getRainfallByPostcode(farm.ClimateDataPostCode, request);

    const rainfallValue = farm?.Rainfall;

    if (
      rainfallValue !== null &&
      rainfallValue !== undefined &&
      rainfallValue / 2 !== summerRainfall
    ) {
      summerRainfall = Math.round(rainfallValue / 2);
    }

    return summerRainfall;
  }

  async getRainfallByPostcode(postcode, request) {
    if (!postcode) {
      return null;
    }

    const rainfallResponse = await this.mannerRainfallService.getData(
      `climates/rainfall-april-to-september/${postcode}`, request
    );

    if (typeof rainfallResponse.data.value === "number") {
      return rainfallResponse.data.value;
    }

    if (rainfallResponse && typeof rainfallResponse.data.value === "number") {
      return rainfallResponse.data.value;
    }

    if (
      rainfallResponse &&
      typeof rainfallResponse.rainfallAverage === "number"
    ) {
      return rainfallResponse.rainfallAverage;
    }

    if (rainfallResponse && typeof rainfallResponse.rainfall === "number") {
      return rainfallResponse.rainfall;
    }

    return null;
  }
}

module.exports = { SiteClassService };
