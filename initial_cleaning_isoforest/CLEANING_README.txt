1) Please create a folder named "data" (storing raw csv). 
2) Download raw data from Data.CMS.gov for years 2022-2024:
	Medicare Part D Prescribers - by Geography and Drug
	Medicare Part D Prescribers by Provider and Drug
	Medicare Part D Prescribers by Provider
3) Download HUD-USPS Zip Code crosswalk data from huduser.gov for years 2022-2024:
 	Dataset should export as: ZIP-COUNTY_032023 or something similar
4) Code should be ready to run once data files are stored.
	

-medicare_clean_final.py

This cleans the raw data obtained from above and stores it as both a csv and parquet (not used)

-provider_scoring_final.ipynb

This performs the basic peer z-score statistical detection method and isolation forest model
